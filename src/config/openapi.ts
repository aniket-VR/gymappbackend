import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { registerAdminDocs } from '../modules/admin/admin.docs.js';
import { registerAttendanceDocs } from '../modules/attendance/attendance.docs.js';
import { registerAuthDocs } from '../modules/auth/auth.docs.js';
import { registerBillingDocs } from '../modules/billing/billing.docs.js';
import { registerDiscoveryDocs } from '../modules/discovery/discovery.docs.js';
import { registerExpensesDocs } from '../modules/expenses/expenses.docs.js';
import { registerGymsDocs } from '../modules/gyms/gyms.docs.js';
import { registerHealthDocs } from '../modules/health/health.docs.js';
import { registerLeadsDocs } from '../modules/leads/leads.docs.js';
import { registerMembersDocs } from '../modules/members/members.docs.js';
import { registerNotificationsDocs } from '../modules/notifications/notifications.docs.js';
import { registerPaymentsDocs } from '../modules/payments/payments.docs.js';
import { registerPlansDocs } from '../modules/plans/plans.docs.js';
import { registerPtDocs } from '../modules/pt/pt.docs.js';
import { registerReportsDocs } from '../modules/reports/reports.docs.js';
import { registerRolesDocs } from '../modules/roles/roles.docs.js';
import { registerStaffDocs } from '../modules/staff/staff.docs.js';
import { registerSubscriptionsDocs } from '../modules/subscriptions/subscriptions.docs.js';
import { registerTrainersDocs } from '../modules/trainers/trainers.docs.js';
import { registerUsersDocs } from '../modules/users/users.docs.js';
import { errorResponseSchema, errorResponses } from '../utils/openapi.js';
import { appInfo } from './app-info.js';

/** Builds the OpenAPI document served by Swagger UI. Each module registers its own paths here. */
export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();

  registry.register('ErrorResponse', errorResponseSchema);
  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description: 'Access token from login, register or refresh. Valid for 15 minutes.',
  });

  registerHealthDocs(registry);
  registerAuthDocs(registry);
  registerUsersDocs(registry);
  registerRolesDocs(registry);
  registerGymsDocs(registry);
  registerStaffDocs(registry);
  registerTrainersDocs(registry);
  registerPlansDocs(registry);
  registerMembersDocs(registry);
  registerSubscriptionsDocs(registry);
  registerPtDocs(registry);
  registerAttendanceDocs(registry);
  registerPaymentsDocs(registry);
  registerExpensesDocs(registry);
  registerNotificationsDocs(registry);
  registerReportsDocs(registry);
  registerBillingDocs(registry);
  registerAdminDocs(registry);
  registerDiscoveryDocs(registry);
  registerLeadsDocs(registry);

  const document = new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'GymConnect API',
      version: appInfo.version,
      description: 'REST API for the GymConnect multi-tenant gym management platform.',
    },
    servers: [{ url: '/' }],
  });
  addReadOnlyResponses(document);
  return document;
}

const WRITE_METHODS = ['post', 'put', 'patch', 'delete'] as const;
const [readOnlyResponse] = Object.values(errorResponses(402));

/**
 * Every gym-scoped write can be refused with 402 once the gym's platform subscription has lapsed
 * (requireGymPermission), so it is documented on all of them here rather than in each module.
 */
function addReadOnlyResponses(document: ReturnType<OpenApiGeneratorV31['generateDocument']>) {
  for (const [path, item] of Object.entries(document.paths ?? {})) {
    if (!path.startsWith('/api/v1/gyms/{gymId}')) continue;
    for (const method of WRITE_METHODS) {
      const operation = item[method];
      if (operation?.responses && !operation.responses['402'] && readOnlyResponse) {
        operation.responses['402'] = readOnlyResponse;
      }
    }
  }
}
