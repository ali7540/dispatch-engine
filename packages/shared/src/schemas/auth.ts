// Auth request/response contracts — docs/API.md §3.
import { z } from 'zod';
import { ROLES } from '../enums.ts';
import { Uuid } from './common.ts';

export const RegisterRequest = z.strictObject({
  email: z.email().max(200),
  password: z.string().min(10).max(200),
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(20).optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequest>;

export const LoginRequest = z.strictObject({
  email: z.email().max(200),
  password: z.string().min(1).max(200),
});
export type LoginRequest = z.infer<typeof LoginRequest>;

export const PublicUser = z.object({
  id: Uuid,
  email: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
  restaurantId: Uuid.optional(),
  riderId: Uuid.optional(),
});
export type PublicUser = z.infer<typeof PublicUser>;

export const AuthResponse = z.object({ user: PublicUser, accessToken: z.string() });
export type AuthResponse = z.infer<typeof AuthResponse>;

export const RefreshResponse = z.object({ accessToken: z.string() });
export type RefreshResponse = z.infer<typeof RefreshResponse>;
export const MeResponse = z.object({ user: PublicUser });
export type MeResponse = z.infer<typeof MeResponse>;
