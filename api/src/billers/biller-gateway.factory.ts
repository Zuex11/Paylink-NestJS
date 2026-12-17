import { Injectable } from '@nestjs/common';
import { AquaCoGateway } from './aquaco.gateway';
import { BillerGateway } from './biller-gateway';
import { ElectroCoGateway } from './electroco.gateway';
import { TimeoutGateway } from './timeout.gateway';
import { TopUpNetGateway } from './topupnet.gateway';

/**
 * Factory pattern: picks the adapter from the biller's integration type
 * (billers.integration_type), and wraps it in the timeout decorator. This
 * is the only place that knows the concrete adapter classes, so adding a
 * biller changes only this module and configuration (NFR-4).
 * Addresses come from the environment: MOCK_BILLERS_URL for the billers,
 * PUBLIC_URL for where TopUpNet sends its callbacks, ELECTROCO_SECRET for
 * signing ElectroCo v2 requests.
 */
@Injectable()
export class BillerGatewayFactory {
  create(integrationType: string, timeoutMs: number): BillerGateway {
    const base = process.env.MOCK_BILLERS_URL ?? 'http://localhost:4000';
    const callbackUrl = `${process.env.PUBLIC_URL ?? 'http://localhost:3000'}/callbacks/topupnet`;
    const adapters: Record<string, () => BillerGateway> = {
      REST_JSON: () =>
        new ElectroCoGateway(base, process.env.ELECTROCO_SECRET ?? ''),
      SOAP_XML: () => new AquaCoGateway(base),
      ASYNC_CALLBACK: () => new TopUpNetGateway(base, callbackUrl),
    };
    const make = adapters[integrationType];
    if (!make) {
      throw new Error(
        `BILLER_NOT_SUPPORTED: no adapter for ${integrationType}`,
      );
    }
    return new TimeoutGateway(make(), timeoutMs);
  }
}
