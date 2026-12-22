// Core API contract types aligned with /openapi.json (expanded in M4/M5).

export interface HealthResponse {
  status: string;
  version: string;
  database_backend: string;
}
