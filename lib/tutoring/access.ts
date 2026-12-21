import 'server-only';

import { isLocalMode } from '@/lib/data-mode';

export function isTutorPilotEnabled() {
  return !isLocalMode() && process.env.TUTOR_PILOT_ENABLED === 'true';
}
