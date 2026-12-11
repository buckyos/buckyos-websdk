import type { AiccClient, AiccError } from '../../aicc_client';
import type { AiResponse, JsonValue, LlmClient, LlmInferenceRequest, ProviderFailure } from '../core/types';
import { LLMComputeException } from '../core/errors';
export declare const REFUSED_QUOTA_EXHAUSTED = "quota_exhausted";
/** The user's AI Credit balance is used up (not a Provider account balance). */
export declare const REFUSED_CREDIT_INSUFFICIENT = "credit_insufficient";
export declare const REFUSED_RESOURCE_NOT_PERMITTED = "resource_not_permitted";
export declare const REFUSED_ATTRIBUTION_UNAVAILABLE = "attribution_unavailable";
/** No configured model can serve the request (Provider model inventory, required capabilities); AICC never switches models itself. */
export declare const REFUSED_NO_CANDIDATE_MODEL = "no_candidate_model";
/** The model does not support the requested operation or parameters. */
export declare const REFUSED_UNSUPPORTED_OPERATION = "unsupported_operation";
/** AICC denied the caller under its access rules (RBAC, API token, identity). */
export declare const REFUSED_POLICY_DENIED = "policy_denied";
/** The service refused the caller's credentials: sign in again, then resume. */
export declare const REFUSED_CREDENTIALS = "credentials";
/** The AI Provider's own account has no balance left: every call through it fails until it is topped up; AICC told
 * the Zone owner with a link to the balance page. */
export declare const REFUSED_PROVIDER_BALANCE_EXHAUSTED = "provider_balance_exhausted";
/** `force_json` without a schema: any JSON object (a bare `{"type":"object"}` gets `{}` from Gemini). */
export declare function anyJsonObjectSchema(): JsonValue;
/** Failure class of an AICC error, `undefined` when the error does not say. */
export declare function aiccProviderFailure(error: Partial<AiccError>): ProviderFailure | undefined;
/** A failed AICC call (a rejected kRPC call) as a provider error. */
export declare function providerErrorFromRpc(context: string, err: unknown): LLMComputeException;
/** `LlmClient` over the page's AICC client. `route_group`: the routing group of the host's session, sent with routed requests. */
export declare class AiccLlmClient implements LlmClient {
    private readonly client;
    private readonly options;
    constructor(client: AiccClient, options?: {
        route_group?: string;
    });
    infer(req: LlmInferenceRequest): Promise<AiResponse>;
    /**
     * The model a routed request lands on must search by itself (Rust
     * `check_web_search`): AICC never switches models, and requiring
     * `web_search` would route past the usecase's own model to one that can.
     */
    private checkWebSearch;
}
//# sourceMappingURL=aicc.d.ts.map