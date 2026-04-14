/**
 * Anonymous API client for the Evo Car Share (Vulog v5) platform.
 *
 * Adapted from /plugins/AnonApi/index.ts for use in a Node.js MCP server.
 * Follows the same Token → Request → Data class hierarchy and quirks
 * (double-token fetch, non-standard OpenID-Connect usage, etc.).
 */

import axios, { AxiosRequestConfig, AxiosInstance } from 'axios';
import {
  Config,
  TokenResponseRaw,
  TokenData,
  parseTokenResponse,
  VehicleModels,
  Options,
  ParkingAreas,
  Homezones,
  Cities,
  AvailableVehicles,
} from './types.js';

// Union of possible anonymous API response types
type AnonResponse = VehicleModels | Options | ParkingAreas | Homezones | Cities | AvailableVehicles;

// ---------------------------------------------------------------------------
// Token — handles OAuth2 client credentials for the anonymous API
// ---------------------------------------------------------------------------

class Token {
  protected tokenData: Array<[string, string]>;
  protected tokenType: string = '';
  protected accessToken: string = '';
  protected tokenExpiry: number = 0;
  private config: Config;

  constructor(config: Config) {
    this.config = config;
    this.tokenData = [
      ['scope', ''],
      ['client_id', config.anonymousClientId],
      ['client_secret', config.anonymousClientSecret],
      ['grant_type', 'client_credentials'],
    ];
  }

  protected fetchNewToken = async (): Promise<void> => {
    const params = new URLSearchParams();
    this.tokenData.forEach((kvArr) => params.append(...kvArr));

    const options: AxiosRequestConfig = {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': this.config.userAgent,
      },
      data: params,
      url: this.config.identityBaseUrl,
    };

    const response = await axios(options);
    const parsed: TokenData = parseTokenResponse(response.data as TokenResponseRaw);
    this.tokenType = parsed.tokenType;
    this.accessToken = parsed.accessToken;
    // Set expiry 50ms before actual to provide a buffer
    this.tokenExpiry = parsed.expiresIn * 1000 + Date.now() - 50;
  };

  private isTokenValid = (): boolean => this.tokenExpiry > Date.now();

  protected getToken = async (): Promise<string> => {
    if (!this.isTokenValid()) {
      await this.fetchNewToken();
    }
    return `${this.tokenType} ${this.accessToken}`;
  };
}

// ---------------------------------------------------------------------------
// Request — wraps axios for authorized GET requests to the anonymous API
// ---------------------------------------------------------------------------

class Request extends Token {
  protected axiosInstance: AxiosInstance;

  constructor(config: Config) {
    super(config);
    this.axiosInstance = axios.create({
      baseURL: config.anonymousBaseUrl,
      headers: {
        'user-agent': config.userAgent,
        'X-API-Key': config.anonymousApiKey,
        accept: 'application/json',
        'content-type': 'application/json',
      },
      // Handle non-standard JSON responses (same as original AnonApi)
      transformResponse: (res: string) => JSON.parse(res.replace(/^\[\](?=\[)/, '')),
    });
  }

  protected getPath = async (path: string, headers: Record<string, string | number> = {}): Promise<AnonResponse> => {
    const tokenString = await this.getToken();
    const mergedHeaders = Object.assign({ authorization: tokenString }, headers);
    const options: AxiosRequestConfig = { method: 'GET', headers: mergedHeaders, url: path };
    const response = await this.axiosInstance(options);
    return response.data as AnonResponse;
  };
}

// ---------------------------------------------------------------------------
// Data — public class for fetching all anonymous API data
// ---------------------------------------------------------------------------

export class Data extends Request {
  /**
   * Fetch all data from the anonymous API.
   * Defaults to downtown Vancouver if no coordinates are provided.
   */
  public getAll = async (
    lat = 49.279845,
    lon = -123.102007,
  ): Promise<[VehicleModels, Options, ParkingAreas, Homezones, Cities, AvailableVehicles]> => {
    // Request two tokens before making any API calls (mimics real client behavior)
    await this.fetchNewToken();
    await this.fetchNewToken();

    const models = (await this.getPath('/models')) as VehicleModels;
    const options = (await this.getPath('/options')) as Options;
    const parking = (await this.getPath('/mapping/layers')) as ParkingAreas;
    const homezones = (await this.getPath('/mapping/homezones')) as Homezones;
    const cities = (await this.getPath('/cities')) as Cities;

    const vehicles = (await this.getPath(`/availableVehicles/${cities[0].id}`, {
      'user-lat': lat,
      'user-lon': lon,
    })) as AvailableVehicles;

    return [models, options, parking, homezones, cities, vehicles];
  };

  /**
   * Convenience method: fetch just available vehicles near a location.
   * Internally calls getAll and returns only the vehicles array.
   */
  public getAvailableVehicles = async (lat?: number, lon?: number): Promise<AvailableVehicles> => {
    const [, , , , , vehicles] = await this.getAll(lat, lon);
    return vehicles;
  };

  /**
   * Convenience method: fetch cities data (needed for serviceId/cityId).
   */
  public getCities = async (): Promise<Cities> => {
    const [, , , , cities] = await this.getAll();
    return cities;
  };
}
