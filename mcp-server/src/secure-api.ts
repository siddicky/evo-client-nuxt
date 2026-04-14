/**
 * Authenticated API client for the Evo Car Share (Vulog v5) platform.
 *
 * Handles user login (OAuth2 Resource Owner Password Credentials grant),
 * vehicle booking, active booking retrieval, and booking cancellation.
 *
 * Follows the same Token → Request → Api class hierarchy as AnonApi.
 *
 * Auth infrastructure discovered via proxy capture:
 *   - Identity Provider: Keycloak at aima-us.vulog.net/auth/realms/BCAA-CAYVR
 *   - Secure client ID: BCAA-CAYVR_secure
 *   - Front-office API: evo-fo.vulog.center
 *   - Token type: Bearer JWT (~5 min lifetime)
 *
 * Booking endpoint paths are still being refined via proxy capture.
 * Update the ENDPOINTS object below as more traffic is captured.
 */

import axios, { AxiosRequestConfig, AxiosInstance } from 'axios';
import {
  Config,
  TokenResponseRaw,
  TokenData,
  parseTokenResponse,
  Booking,
  UserProfile,
} from './types.js';

// ---------------------------------------------------------------------------
// Endpoint paths — update these once real API traffic is captured
// ---------------------------------------------------------------------------

const ENDPOINTS = {
  /** POST body for booking: { vehicleId, serviceId, cityId } */
  BOOK_VEHICLE: '/bookings',
  /** GET — returns array of active bookings */
  ACTIVE_BOOKINGS: '/bookings/active',
  /** DELETE /bookings/{bookingId} */
  CANCEL_BOOKING: (id: string) => `/bookings/${id}`,
  /** GET — returns user profile */
  USER_PROFILE: '/users/me',
} as const;

// ---------------------------------------------------------------------------
// Token — handles OAuth2 password grant for authenticated users
// ---------------------------------------------------------------------------

class Token {
  protected tokenType: string = '';
  protected accessToken: string = '';
  protected refreshTokenValue: string = '';
  protected tokenExpiry: number = 0;
  protected refreshExpiry: number = 0;
  protected authenticated: boolean = false;
  protected config: Config;

  constructor(config: Config) {
    this.config = config;
  }

  /**
   * Authenticate a user with their Evo account credentials.
   * Uses OAuth2 Resource Owner Password Credentials grant.
   */
  protected loginWithCredentials = async (username: string, password: string): Promise<void> => {
    const params = new URLSearchParams();
    params.append('scope', '');
    params.append('client_id', this.config.secureClientId);
    params.append('client_secret', this.config.secureClientSecret);
    params.append('grant_type', 'password');
    params.append('username', username);
    params.append('password', password);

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
    this.applyToken(parseTokenResponse(response.data as TokenResponseRaw));
    this.authenticated = true;
  };

  /**
   * Refresh the access token using the refresh token.
   */
  protected refreshAuth = async (): Promise<void> => {
    if (!this.refreshTokenValue) {
      throw new Error('No refresh token available. Please login again.');
    }

    const params = new URLSearchParams();
    params.append('client_id', this.config.secureClientId);
    params.append('client_secret', this.config.secureClientSecret);
    params.append('grant_type', 'refresh_token');
    params.append('refresh_token', this.refreshTokenValue);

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
    this.applyToken(parseTokenResponse(response.data as TokenResponseRaw));
  };

  private applyToken(token: TokenData): void {
    this.tokenType = token.tokenType;
    this.accessToken = token.accessToken;
    this.refreshTokenValue = token.refreshToken;
    // Buffer of 50ms before actual expiry
    this.tokenExpiry = token.expiresIn * 1000 + Date.now() - 50;
    this.refreshExpiry = token.refreshExpiresIn * 1000 + Date.now() - 50;
  }

  private isTokenValid = (): boolean => this.tokenExpiry > Date.now();
  private isRefreshValid = (): boolean => this.refreshExpiry > Date.now();

  protected getToken = async (): Promise<string> => {
    if (!this.authenticated) {
      throw new Error('Not authenticated. Please login first.');
    }
    if (!this.isTokenValid()) {
      if (this.isRefreshValid()) {
        await this.refreshAuth();
      } else {
        throw new Error('Session expired. Please login again.');
      }
    }
    return `${this.tokenType} ${this.accessToken}`;
  };

  protected clearAuth = (): void => {
    this.tokenType = '';
    this.accessToken = '';
    this.refreshTokenValue = '';
    this.tokenExpiry = 0;
    this.refreshExpiry = 0;
    this.authenticated = false;
  };

  public isAuthenticated = (): boolean => this.authenticated;
}

// ---------------------------------------------------------------------------
// Request — wraps axios for authorized GET/POST/DELETE to the secure API
// ---------------------------------------------------------------------------

class Request extends Token {
  protected axiosInstance: AxiosInstance;

  constructor(config: Config) {
    super(config);
    this.axiosInstance = axios.create({
      baseURL: config.secureBaseUrl,
      headers: {
        'user-agent': config.userAgent,
        'X-API-Key': config.secureApiKey,
        accept: 'application/json',
        'content-type': 'application/json',
      },
    });
  }

  protected getPath = async (path: string, headers: Record<string, string> = {}): Promise<unknown> => {
    const tokenString = await this.getToken();
    const mergedHeaders = Object.assign({ authorization: tokenString }, headers);
    const response = await this.axiosInstance({ method: 'GET', headers: mergedHeaders, url: path });
    return response.data;
  };

  protected postPath = async (path: string, data?: unknown, headers: Record<string, string> = {}): Promise<unknown> => {
    const tokenString = await this.getToken();
    const mergedHeaders = Object.assign({ authorization: tokenString }, headers);
    const response = await this.axiosInstance({ method: 'POST', headers: mergedHeaders, url: path, data });
    return response.data;
  };

  protected deletePath = async (path: string, headers: Record<string, string> = {}): Promise<unknown> => {
    const tokenString = await this.getToken();
    const mergedHeaders = Object.assign({ authorization: tokenString }, headers);
    const response = await this.axiosInstance({ method: 'DELETE', headers: mergedHeaders, url: path });
    return response.data;
  };
}

// ---------------------------------------------------------------------------
// Api — public interface for login, booking, and cancellation
// ---------------------------------------------------------------------------

export class Api extends Request {
  /**
   * Login with Evo account credentials.
   * Returns the user profile on success.
   */
  public login = async (username: string, password: string): Promise<UserProfile> => {
    await this.loginWithCredentials(username, password);
    return this.getProfile();
  };

  /**
   * Logout — clears all stored tokens.
   */
  public logout = (): void => {
    this.clearAuth();
  };

  /**
   * Fetch the authenticated user's profile.
   */
  public getProfile = async (): Promise<UserProfile> => {
    const data = await this.getPath(ENDPOINTS.USER_PROFILE);
    return data as UserProfile;
  };

  /**
   * Book an available vehicle.
   *
   * @param vehicleId - The vehicle's description.id (UUID)
   * @param serviceId - The service ID from the city's services array
   * @param cityId    - The city ID
   * @returns The created booking
   */
  public bookVehicle = async (vehicleId: string, serviceId: string, cityId: string): Promise<Booking> => {
    const data = await this.postPath(ENDPOINTS.BOOK_VEHICLE, {
      vehicleId,
      serviceId,
      cityId,
    });
    return data as Booking;
  };

  /**
   * Get the user's active booking, if any.
   * Returns null if no active booking exists.
   */
  public getActiveBooking = async (): Promise<Booking | null> => {
    const data = await this.getPath(ENDPOINTS.ACTIVE_BOOKINGS);
    const bookings = data as Booking[];
    return bookings.length > 0 ? bookings[0] : null;
  };

  /**
   * Cancel an active booking by its ID.
   */
  public cancelBooking = async (bookingId: string): Promise<void> => {
    await this.deletePath(ENDPOINTS.CANCEL_BOOKING(bookingId));
  };
}
