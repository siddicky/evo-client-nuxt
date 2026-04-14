/**
 * Evo Car Booking MCP Server
 *
 * Exposes tools for finding, booking, and cancelling Evo Car Share vehicles
 * via the Model Context Protocol (MCP). Designed for use with Claude Code
 * and other MCP-compatible AI clients.
 *
 * Tools:
 *   find_nearby_cars  — Find available vehicles near a lat/lon
 *   get_car_details   — Look up a vehicle by license plate
 *   login             — Authenticate with Evo account credentials
 *   book_car          — Book an available vehicle
 *   get_active_booking — Check current active booking
 *   cancel_booking    — Cancel an active booking
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';

import { Data as AnonApiData } from './anon-api.js';
import { Api as SecureApi } from './secure-api.js';
import {
  Config,
  AvailableVehicle,
  AvailableVehicles,
  Cities,
  geoDistance,
} from './types.js';

// ---------------------------------------------------------------------------
// Environment / Config
// ---------------------------------------------------------------------------

// Load .env from the parent repo root (shares config with the Nuxt app)
loadEnv({ path: resolve(import.meta.dirname, '../../.env') });

function loadConfig(): Config {
  const required = (key: string): string => {
    const val = process.env[key];
    if (!val) {
      throw new Error(`Missing required environment variable: ${key}`);
    }
    return val;
  };

  return {
    identityBaseUrl: required('IDENTITY_BASE_URL'),
    anonymousClientId: required('ANONYMOUS_CLIENT_ID'),
    anonymousClientSecret: required('ANONYMOUS_CLIENT_SECRET'),
    anonymousBaseUrl: required('ANONYMOUS_BASE_URL'),
    anonymousApiKey: required('ANONYMOUS_API_KEY'),
    secureClientId: required('SECURE_CLIENT_ID'),
    secureClientSecret: required('SECURE_CLIENT_SECRET'),
    secureBaseUrl: required('SECURE_BASE_URL'),
    secureApiKey: required('SECURE_API_KEY'),
    userAgent: required('USER_AGENT'),
  };
}

// ---------------------------------------------------------------------------
// State — maintained in-memory for the session lifetime
// ---------------------------------------------------------------------------

let config: Config;
let anonApi: AnonApiData;
let secureApi: SecureApi;

// Cache for cities data (rarely changes, avoids refetching per tool call)
let cachedCities: Cities | null = null;
let cachedVehicles: AvailableVehicles | null = null;
let vehicleCacheTime: number = 0;
const VEHICLE_CACHE_TTL_MS = 60_000; // 1 minute

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatVehicle(v: AvailableVehicle): Record<string, unknown> {
  return {
    plate: v.description.plate,
    model: v.description.model,
    vehicleId: v.description.id,
    serviceId: v.description.serviceId,
    cityId: v.description.cityId,
    fuel: `${v.status.energyLevel}%`,
    position: v.location.position,
    distance: v.distance != null ? formatDistance(v.distance) : undefined,
  };
}

function formatDistance(meters: number): string {
  if (meters > 999) {
    return `${(Math.round(meters / 10) / 100).toFixed(2)} km`;
  }
  return `${meters} m`;
}

async function getVehicles(lat: number, lon: number): Promise<AvailableVehicles> {
  const now = Date.now();
  if (cachedVehicles && now - vehicleCacheTime < VEHICLE_CACHE_TTL_MS) {
    // Recalculate distances for the new position
    for (const v of cachedVehicles) {
      v.distance = geoDistance(v.location.position.lat, v.location.position.lon, lat, lon);
    }
    return cachedVehicles;
  }
  const vehicles = await anonApi.getAvailableVehicles(lat, lon);
  for (const v of vehicles) {
    v.distance = geoDistance(v.location.position.lat, v.location.position.lon, lat, lon);
  }
  cachedVehicles = vehicles;
  vehicleCacheTime = Date.now();
  return vehicles;
}

async function getCities(): Promise<Cities> {
  if (cachedCities) return cachedCities;
  const [, , , , cities] = await anonApi.getAll();
  cachedCities = cities;
  return cities;
}

async function findVehicleByPlate(plate: string): Promise<{
  vehicle: AvailableVehicle;
  serviceId: string;
  cityId: string;
} | null> {
  // Fetch vehicles near Vancouver default to search across all available
  const vehicles = await getVehicles(49.279845, -123.102007);
  const normalizedPlate = plate.replace(/\s+/g, '').toUpperCase();
  const vehicle = vehicles.find(
    (v) => v.description.plate.replace(/\s+/g, '').toUpperCase() === normalizedPlate,
  );
  if (!vehicle) return null;

  const cities = await getCities();
  const city = cities.find((c) => c.id === vehicle.description.cityId);
  const serviceId = city?.services[0]?.id ?? vehicle.description.serviceId;

  return {
    vehicle,
    serviceId,
    cityId: vehicle.description.cityId,
  };
}

// ---------------------------------------------------------------------------
// MCP Server
// ---------------------------------------------------------------------------

const server = new McpServer({
  name: 'evo-car-booking',
  version: '1.0.0',
});

// --- Tool: find_nearby_cars ---
server.tool(
  'find_nearby_cars',
  'Find available Evo Car Share vehicles near a location. Returns vehicles sorted by distance.',
  {
    lat: z.number().describe('Latitude (e.g. 49.28 for Vancouver)'),
    lon: z.number().describe('Longitude (e.g. -123.12 for Vancouver)'),
    limit: z.number().min(1).max(50).default(10).describe('Max number of vehicles to return (default 10)'),
  },
  async ({ lat, lon, limit }) => {
    try {
      const vehicles = await getVehicles(lat, lon);
      // Sort by distance
      vehicles.sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
      const nearest = vehicles.slice(0, limit);
      const results = nearest.map(formatVehicle);
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(results, null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        content: [{ type: 'text' as const, text: `Error finding cars: ${(error as Error).message}` }],
        isError: true,
      };
    }
  },
);

// --- Tool: get_car_details ---
server.tool(
  'get_car_details',
  'Get details of a specific Evo vehicle by its license plate number.',
  {
    plate: z.string().describe('License plate number (e.g. "AB1 23C")'),
  },
  async ({ plate }) => {
    try {
      const result = await findVehicleByPlate(plate);
      if (!result) {
        return {
          content: [{ type: 'text' as const, text: `No available vehicle found with plate "${plate}".` }],
        };
      }
      const details = formatVehicle(result.vehicle);
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(details, null, 2) }],
      };
    } catch (error) {
      return {
        content: [{ type: 'text' as const, text: `Error looking up vehicle: ${(error as Error).message}` }],
        isError: true,
      };
    }
  },
);

// --- Tool: login ---
server.tool(
  'login',
  'Authenticate with your Evo Car Share account. Required before booking or cancelling.',
  {
    username: z.string().describe('Evo account email address'),
    password: z.string().describe('Evo account password'),
  },
  async ({ username, password }) => {
    try {
      const profile = await secureApi.login(username, password);
      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully logged in as ${profile.firstName} ${profile.lastName} (${profile.email}).`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text' as const,
            text: `Login failed: ${(error as Error).message}. Please check your credentials.`,
          },
        ],
        isError: true,
      };
    }
  },
);

// --- Tool: book_car ---
server.tool(
  'book_car',
  'Book an available Evo vehicle. You must be logged in first (use the login tool). The vehicle is identified by its license plate.',
  {
    plate: z.string().describe('License plate of the vehicle to book (e.g. "AB1 23C")'),
  },
  async ({ plate }) => {
    if (!secureApi.isAuthenticated()) {
      return {
        content: [{ type: 'text' as const, text: 'You must login first. Use the login tool to authenticate.' }],
        isError: true,
      };
    }

    try {
      const result = await findVehicleByPlate(plate);
      if (!result) {
        return {
          content: [
            { type: 'text' as const, text: `No available vehicle found with plate "${plate}". It may already be booked.` },
          ],
          isError: true,
        };
      }

      const booking = await secureApi.bookVehicle(
        result.vehicle.description.id,
        result.serviceId,
        result.cityId,
      );

      // Invalidate vehicle cache since this vehicle is now booked
      cachedVehicles = null;

      return {
        content: [
          {
            type: 'text' as const,
            text: [
              `Vehicle booked successfully!`,
              ``,
              `Booking ID: ${booking.id}`,
              `Vehicle: ${result.vehicle.description.plate} (${result.vehicle.description.model})`,
              `Fuel: ${result.vehicle.status.energyLevel}%`,
              `Status: ${booking.status}`,
              `Booked at: ${booking.startTime}`,
              `Expires at: ${booking.expiryTime}`,
              ``,
              `Location: ${result.vehicle.location.position.lat}, ${result.vehicle.location.position.lon}`,
            ].join('\n'),
          },
        ],
      };
    } catch (error) {
      return {
        content: [{ type: 'text' as const, text: `Booking failed: ${(error as Error).message}` }],
        isError: true,
      };
    }
  },
);

// --- Tool: get_active_booking ---
server.tool(
  'get_active_booking',
  'Check if you have an active Evo booking. Must be logged in.',
  {},
  async () => {
    if (!secureApi.isAuthenticated()) {
      return {
        content: [{ type: 'text' as const, text: 'You must login first. Use the login tool to authenticate.' }],
        isError: true,
      };
    }

    try {
      const booking = await secureApi.getActiveBooking();
      if (!booking) {
        return {
          content: [{ type: 'text' as const, text: 'No active booking found.' }],
        };
      }

      return {
        content: [
          {
            type: 'text' as const,
            text: [
              `Active Booking:`,
              ``,
              `Booking ID: ${booking.id}`,
              `Vehicle: ${booking.vehiclePlate} (${booking.vehicleModel})`,
              `Status: ${booking.status}`,
              `Booked at: ${booking.startTime}`,
              `Expires at: ${booking.expiryTime}`,
            ].join('\n'),
          },
        ],
      };
    } catch (error) {
      return {
        content: [{ type: 'text' as const, text: `Error checking booking: ${(error as Error).message}` }],
        isError: true,
      };
    }
  },
);

// --- Tool: cancel_booking ---
server.tool(
  'cancel_booking',
  'Cancel an active Evo booking. Must be logged in.',
  {
    booking_id: z.string().describe('The booking ID to cancel (from get_active_booking)'),
  },
  async ({ booking_id }) => {
    if (!secureApi.isAuthenticated()) {
      return {
        content: [{ type: 'text' as const, text: 'You must login first. Use the login tool to authenticate.' }],
        isError: true,
      };
    }

    try {
      await secureApi.cancelBooking(booking_id);
      // Invalidate vehicle cache since the vehicle is now available again
      cachedVehicles = null;

      return {
        content: [
          {
            type: 'text' as const,
            text: `Booking ${booking_id} has been cancelled successfully.`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [{ type: 'text' as const, text: `Cancellation failed: ${(error as Error).message}` }],
        isError: true,
      };
    }
  },
);

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main() {
  config = loadConfig();
  anonApi = new AnonApiData(config);
  secureApi = new SecureApi(config);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error('Fatal error starting MCP server:', error);
  process.exit(1);
});
