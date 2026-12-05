import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { ForbiddenError, ValidationError } from '../../utils/errors.js';
import { BASIS_POINTS } from '../../utils/money.js';
import { hasPermission } from '../roles/roles.permissions.js';
import { MAX_DISCOUNT_BPS_WITHOUT_APPROVAL } from './subscriptions.validation.js';

/**
 * Discount rules for every sale (subscriptions, PT packages): never more than the amount, and
 * above MAX_DISCOUNT_BPS_WITHOUT_APPROVAL of it only with discounts:unlimited.
 */
export function assertDiscountAllowed(
  tenant: TenantContext,
  grossPaise: number,
  discountPaise: number,
): void {
  if (discountPaise > grossPaise) {
    throw new ValidationError([
      {
        location: 'body',
        path: 'discountPaise',
        message: `cannot exceed the amount (${grossPaise} paise)`,
      },
    ]);
  }
  if (
    discountPaise * BASIS_POINTS > grossPaise * MAX_DISCOUNT_BPS_WITHOUT_APPROVAL &&
    !hasPermission(tenant.role, 'discounts:unlimited')
  ) {
    throw new ForbiddenError(
      `Your role can give at most ${MAX_DISCOUNT_BPS_WITHOUT_APPROVAL / 100}% discount`,
      'DISCOUNT_NOT_ALLOWED',
    );
  }
}
