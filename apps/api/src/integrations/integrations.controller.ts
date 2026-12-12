import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createApiKeyRequest, createWebhookEndpointRequest, updateConnectorRequest, updateWebhookEndpointRequest } from '@resmart/contracts';
import type {
  ApiKeyDto,
  ConnectorDto,
  CreatedApiKeyDto,
  WebhookDeliveryDto,
  WebhookDispatchResultDto,
  WebhookEndpointDto,
  WebhookSecretDto
} from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { IntegrationsService } from './integrations.service';
import { ConnectorsService } from '../connectors/connectors.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

function invalid(error: { issues: { path: (string | number)[]; message: string }[] }): ValidationError {
  return new ValidationError(error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
}

/** Integration console (T4.2, FR-25-04/05/06): keys, endpoints, deliveries. */
@Controller('integrations')
export class IntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly connectors: ConnectorsService
  ) {}

  @Get('api-keys')
  @RequirePermission('integrations.read')
  async listApiKeys(@Req() req: AuthedRequest): Promise<ApiKeyDto[]> {
    return this.integrations.listApiKeys(req.tenantId!);
  }

  @Post('api-keys')
  @RequirePermission('integrations.manage')
  async createApiKey(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<CreatedApiKeyDto> {
    const parsed = createApiKeyRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.integrations.createApiKey(req.tenantId!, req.userId, parsed.data);
  }

  @Post('api-keys/:id/revoke')
  @RequirePermission('integrations.manage')
  async revokeApiKey(@Req() req: AuthedRequest, @Param('id') id: string): Promise<ApiKeyDto> {
    return this.integrations.revokeApiKey(req.tenantId!, req.userId, id);
  }

  @Get('webhooks')
  @RequirePermission('integrations.read')
  async listEndpoints(@Req() req: AuthedRequest): Promise<WebhookEndpointDto[]> {
    return this.integrations.listEndpoints(req.tenantId!);
  }

  @Post('webhooks')
  @RequirePermission('integrations.manage')
  async createEndpoint(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<WebhookEndpointDto> {
    const parsed = createWebhookEndpointRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.integrations.createEndpoint(req.tenantId!, req.userId, parsed.data);
  }

  @Post('webhooks/dispatch')
  @RequirePermission('integrations.manage')
  async dispatch(@Req() req: AuthedRequest): Promise<WebhookDispatchResultDto> {
    return this.integrations.dispatch(req.tenantId!, req.userId);
  }

  @Patch('webhooks/:id')
  @RequirePermission('integrations.manage')
  async setEnabled(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<WebhookEndpointDto> {
    const parsed = updateWebhookEndpointRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.integrations.setEndpointEnabled(req.tenantId!, req.userId, id, parsed.data.enabled);
  }

  @Post('webhooks/:id/rotate-secret')
  @RequirePermission('integrations.manage')
  async rotateSecret(@Req() req: AuthedRequest, @Param('id') id: string): Promise<WebhookSecretDto> {
    return this.integrations.rotateEndpointSecret(req.tenantId!, req.userId, id);
  }

  @Get('webhooks/:id/secret')
  @RequirePermission('integrations.manage')
  async revealSecret(@Req() req: AuthedRequest, @Param('id') id: string): Promise<WebhookSecretDto> {
    return this.integrations.revealEndpointSecret(req.tenantId!, req.userId, id);
  }

  @Get('deliveries')
  @RequirePermission('integrations.read')
  async listDeliveries(@Req() req: AuthedRequest, @Query('limit') limit?: string): Promise<WebhookDeliveryDto[]> {
    return this.integrations.listDeliveries(req.tenantId!, limit ? Number(limit) : 50);
  }

  @Post('deliveries/:id/retry')
  @RequirePermission('integrations.manage')
  async retry(@Req() req: AuthedRequest, @Param('id') id: string): Promise<WebhookDeliveryDto> {
    return this.integrations.retryDelivery(req.tenantId!, req.userId, id);
  }

  @Post('deliveries/:id/replay')
  @RequirePermission('integrations.manage')
  async replay(@Req() req: AuthedRequest, @Param('id') id: string): Promise<WebhookDeliveryDto> {
    return this.integrations.replayDelivery(req.tenantId!, req.userId, id);
  }

  /** Connector health (FR-25-06): state, last activity, errors, pause switch. */
  @Get('connectors')
  @RequirePermission('integrations.read')
  async listConnectors(@Req() req: AuthedRequest): Promise<ConnectorDto[]> {
    return this.connectors.list(req.tenantId!);
  }

  @Patch('connectors/:key')
  @RequirePermission('integrations.manage')
  async updateConnector(@Req() req: AuthedRequest, @Param('key') key: string, @Body() raw: unknown): Promise<ConnectorDto> {
    const parsed = updateConnectorRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.connectors.setEnabled(req.tenantId!, req.userId, key, parsed.data);
  }
}
