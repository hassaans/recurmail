/** The inline message per field, for the fields that need fixing. */
export interface FieldErrors {
  sender?: string;
  to?: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  message?: string;
  days?: string;
  custom?: string;
  time?: string;
  timezone?: string;
}
