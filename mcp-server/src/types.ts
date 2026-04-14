/**
 * Shared types for the Evo Car Booking MCP Server.
 *
 * Vehicle-related types are adapted from the existing AnonApi plugin
 * (plugins/AnonApi/index.ts) in the Nuxt app. Booking and auth types
 * are new additions based on common Vulog v5 API patterns.
 */

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface Config {
  identityBaseUrl: string;
  anonymousClientId: string;
  anonymousClientSecret: string;
  anonymousBaseUrl: string;
  anonymousApiKey: string;
  secureClientId: string;
  secureClientSecret: string;
  secureBaseUrl: string;
  secureApiKey: string;
  userAgent: string;
}

// ---------------------------------------------------------------------------
// Token / Auth
// ---------------------------------------------------------------------------

export interface TokenResponseRaw {
  access_token: string;
  expires_in: number;
  refresh_expires_in: number;
  refresh_token: string;
  token_type: string;
}

export interface TokenData {
  accessToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
  refreshToken: string;
  tokenType: string;
}

export function parseTokenResponse(raw: TokenResponseRaw): TokenData {
  return {
    accessToken: raw.access_token,
    expiresIn: raw.expires_in,
    refreshExpiresIn: raw.refresh_expires_in,
    refreshToken: raw.refresh_token,
    tokenType: raw.token_type,
  };
}

// ---------------------------------------------------------------------------
// Geo
// ---------------------------------------------------------------------------

export interface Position {
  lat: number;
  lon: number;
}

// ---------------------------------------------------------------------------
// Vehicles (from AnonApi types)
// ---------------------------------------------------------------------------

export interface VehicleModel {
  autonomy: number;
  autonomyUnit: string;
  energyType: string;
  iconsUrl: string;
  id: number;
  manufacturer: string | null;
  name: string;
  pricingInfo: string | null;
  seats: number;
  tokenIconsUrl: string;
  vehicleType: string;
}

export type VehicleModels = VehicleModel[];

export interface AvailableVehicle {
  description: VehicleDescription;
  location: VehicleLocation;
  status: VehicleStatus;
  distance?: number;
}

export interface VehicleDescription {
  cityId: string;
  iconsUrl: string;
  id: string;
  model: string;
  modelId: number;
  name: string;
  optionIds: unknown[];
  plate: string;
  pricingInfo: {
    pricingId: string;
    type: string;
  };
  serviceId: string;
  tokenIconsUrl: string;
}

export interface VehicleLocation {
  address: { country: string };
  position: Position;
}

export interface VehicleStatus {
  energyLevel: number;
  energyLevel2: number;
  isCharging: boolean;
}

export type AvailableVehicles = AvailableVehicle[];

// ---------------------------------------------------------------------------
// Cities / Services
// ---------------------------------------------------------------------------

export interface City {
  contactPhoneNumber: string | null;
  contactUrl: string | null;
  currency_code: string;
  distanceUnit: string;
  faqUrl: string | null;
  homezoneIds: string[];
  id: string;
  imagesUrl: string;
  layerIds: string[];
  locale: string;
  name: string;
  position: Position;
  radius: number;
  services: Service[];
  termsOfUseUpdateDatetime: string;
  termsOfUseUrl: string;
  timeZone: string;
  tokenIconsUrl: string | null;
  zoneId: string | null;
  zoomLevel: number;
}

export interface Service {
  bookingValidity: number;
  cityId: string;
  id: string;
  maxConcurrentTrips: number;
  name: string;
  pois: string[];
  status: string;
  type: string;
  vehiclesInService: number;
  visibility: string;
  zoneFillColor: string | null;
  zoneOutlineColor: string | null;
  zones: string[];
}

export type Cities = City[];

// ---------------------------------------------------------------------------
// Parking / Homezones (simplified — full GeoJSON not needed in MCP context)
// ---------------------------------------------------------------------------

export interface ParkingArea {
  id: string;
  serviceId: string;
  serviceType: string;
  serviceVisibility: string;
  content: unknown;
}

export type ParkingAreas = ParkingArea[];

export interface Homezone {
  id: string;
  serviceId: string;
  serviceType: string;
  serviceVisibility: string;
  zone: unknown;
}

export type Homezones = Homezone[];

export interface Option {
  [propName: string]: unknown;
}

export type Options = Option[];

// ---------------------------------------------------------------------------
// Booking (Vulog v5 patterns — endpoints to be refined via proxy capture)
// ---------------------------------------------------------------------------

export type BookingStatus = 'ACTIVE' | 'CANCELLED' | 'EXPIRED' | 'COMPLETED';

export interface Booking {
  id: string;
  vehicleId: string;
  vehiclePlate: string;
  vehicleModel: string;
  status: BookingStatus;
  startTime: string;
  expiryTime: string;
  serviceId: string;
  cityId: string;
}

// ---------------------------------------------------------------------------
// User Profile
// ---------------------------------------------------------------------------

export interface UserProfile {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Haversine distance in meters between two positions. */
export function geoDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRadians = (deg: number) => (deg * Math.PI) / 180;
  const latRad1 = toRadians(lat1);
  const latRad2 = toRadians(lat2);
  const lonDiffRad = toRadians(lon2 - lon1);
  const R = 6371e3;
  return Math.round(
    Math.acos(
      Math.sin(latRad1) * Math.sin(latRad2) +
        Math.cos(latRad1) * Math.cos(latRad2) * Math.cos(lonDiffRad),
    ) * R,
  );
}
