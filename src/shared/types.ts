import { z } from 'zod';

export const ReasonCodeSchema = z.enum([
  'CUSTOMER_NOT_REACHABLE',
  'ADDRESS_ISSUE',
  'FUTURE_DELIVERY_REQUESTED',
  'CUSTOMER_REFUSED',
  'COD_NOT_READY',
]);
export type ReasonCode = z.infer<typeof ReasonCodeSchema>;

export const LanguageSchema = z.enum(['en', 'hi', 'hinglish', 'ta']);
export type Language = z.infer<typeof LanguageSchema>;

export const SlotSchema = z.enum(['morning', 'afternoon', 'evening']);
export type Slot = z.infer<typeof SlotSchema>;

export const ActionTypeSchema = z.enum([
  'reattempt',
  'address_update',
  'prepaid',
  'rto',
  'opt_out',
]);
export type ActionType = z.infer<typeof ActionTypeSchema>;

export const ConversationStateSchema = z.enum([
  'opening_sent',
  'awaiting_info',
  'awaiting_confirmation',
  'resolved_rescued',
  'resolved_rto',
  'opted_out',
  'closed_politely',
  'escalated',
]);
export type ConversationState = z.infer<typeof ConversationStateSchema>;

export const IntentSchema = z.enum([
  'reattempt',
  'address_update',
  'prepaid',
  'rto',
  'opt_out',
  'confirm_yes',
  'confirm_no',
  'abuse',
  'no_promise',
  'off_topic',
  'pincode_only',
  'ambiguous',
]);
export type Intent = z.infer<typeof IntentSchema>;

export const PendingActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('reattempt'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dayOffset: z.number().int().min(0).max(3).optional(),
    slot: SlotSchema,
    note: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal('address_update'),
    line1: z.string().min(3).max(200),
    landmark: z.string().min(2).max(120),
    city: z.string().min(2).max(80).optional(),
    pincode: z.string().regex(/^\d{6}$/),
  }),
  z.object({
    action: z.literal('prepaid'),
  }),
  z.object({
    action: z.literal('rto'),
    reason: z.string().min(2).max(200).default('Customer requested return'),
  }),
]);
export type PendingAction = z.infer<typeof PendingActionSchema>;

export const EvalCreateSchema = z.object({
  awb: z.string().min(3).max(64),
  tms_api_key: z.string().min(3).max(256),
});

export const EvalMessageSchema = z.object({
  text: z.string().min(1).max(2000),
});

export const HumanReplySchema = z.object({
  text: z.string().min(1).max(2000),
});

export const OperatorActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('reattempt'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    slot: SlotSchema,
    note: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal('address_update'),
    line1: z.string().min(3).max(200),
    landmark: z.string().min(2).max(120),
    city: z.string().min(2).max(80),
    pincode: z.string().regex(/^\d{6}$/),
  }),
  z.object({
    action: z.literal('prepaid'),
  }),
  z.object({
    action: z.literal('rto'),
    reason: z.string().min(2).max(200),
  }),
  z.object({
    action: z.literal('opt_out'),
  }),
]);

export const BrandConfigSchema = z.object({
  name: z.string().min(1).max(80),
  tone: z.enum(['warm_professional', 'friendly_casual', 'concise_formal']).default('warm_professional'),
  allowed_languages: z.array(LanguageSchema).min(1),
  allowed_actions: z.array(ActionTypeSchema).min(1),
  avg_rto_cost_inr: z.number().int().min(50).max(2000).default(175),
});

export interface BrandConfig {
  id: string;
  tenant_id: string;
  name: string;
  tone: 'warm_professional' | 'friendly_casual' | 'concise_formal';
  allowed_languages: Language[];
  allowed_actions: ActionType[];
  avg_rto_cost_inr: number;
  updated_at: string;
}

export const REASON_LABELS: Record<ReasonCode, string> = {
  CUSTOMER_NOT_REACHABLE: 'Not Reachable',
  ADDRESS_ISSUE: 'Address Issue',
  FUTURE_DELIVERY_REQUESTED: 'Future Delivery',
  CUSTOMER_REFUSED: 'Refused',
  COD_NOT_READY: 'COD Not Ready',
};

export const LANGUAGE_LABELS: Record<Language, string> = {
  en: 'English',
  hi: 'Hindi (हिन्दी)',
  hinglish: 'Hinglish',
  ta: 'Tamil (தமிழ்)',
};
