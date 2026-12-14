import type { ZoneUserType } from './runtime';
export type AuthMethod = 'password' | 'exclusive_invite' | 'did_federation' | 'assertion' | 'app_access_token' | 'cross_zone_assertion' | 'oauth';
export type SessionScope = 'account_self' | 'msg_group' | 'aiworkspace' | 'aiworkspace_list' | 'homestation' | 'aicc' | 'msg_inbox';
export type DenyReason = 'session_kind_not_allowed' | 'session_ceiling_exceeded' | 'resource_grant_missing' | 'entry_unavailable' | 'zone_method_disabled' | 'account_state' | 'credential_state' | 'source_revoked' | 'authorization_unavailable';
export declare const DENY_REASONS: readonly DenyReason[];
export type AdjustParty = 'product' | 'self' | 'sharer' | 'admin' | 'none';
export type AdjustLocation = 'reauth' | 'credential' | 'share_panel' | 'cp:sso_settings' | 'cp:users' | 'cp:exclusive_invites';
export interface DenyAdjust {
    party: AdjustParty;
    location?: AdjustLocation;
}
/** A structured denial (D-4); never derived from error text. */
export interface AccessDenial {
    reason: DenyReason;
    adjust: DenyAdjust;
    service?: string;
    method?: string;
    /** Finer outcome a page branches on, e.g. `expired`, `password_required`. */
    detail?: string;
}
export declare const ACCESS_DENIED_ERROR_CODE = "access_denied";
/** Validate a wire denial object; `null` when it is not one. */
export declare function parseAccessDenial(value: unknown): AccessDenial | null;
/** The denial a kRPC failure carries (`code == access_denied`), else `null`. */
export declare function accessDenialOf(error: unknown): AccessDenial | null;
export interface AccountIdentity {
    kind: 'account';
    user_id: string;
    did: string;
    user_type: ZoneUserType;
    show_name: string;
    zone_host: string;
    auth_method?: AuthMethod;
    oauth_source_id?: string;
    restricted: boolean;
    scopes?: SessionScope[];
    password_set: boolean;
}
export interface ExternalIdentity {
    kind: 'external';
    did: string;
    show_name: string;
    zone_host: string;
    auth_method?: AuthMethod;
    oauth_source_id?: string;
    restricted: boolean;
    scopes?: SessionScope[];
}
export interface AnonymousIdentity {
    kind: 'anonymous';
}
/** Whom the browser session speaks for (contract §2.2). */
export type CurrentIdentity = AccountIdentity | ExternalIdentity | AnonymousIdentity;
export declare const ANONYMOUS_IDENTITY: AnonymousIdentity;
export declare function parseCurrentIdentity(value: unknown): CurrentIdentity | null;
/** Stable key of an identity within a Zone; changes whenever the subject does. */
export declare function identityKey(identity: CurrentIdentity): string;
export declare function identityAllows(identity: CurrentIdentity, scope: SessionScope): boolean;
export type EntryMethod = 'guest' | 'password' | 'self_register' | 'did_login' | 'oauth';
export type EntryService = 'aiworkspace' | 'msg-center';
export interface EntryMethods {
    oauth?: boolean;
    guest: boolean;
    password: boolean;
    self_register: boolean;
    did_login: boolean;
}
export interface EntryRef {
    service: EntryService;
    entry_id: string;
}
export interface EntryResource {
    kind: string;
    title: string;
    owner_name?: string;
    /** The resource page: an absolute URL when the resource lives on its own origin (an AI Workspace on
     * `aiws-<id>.<zone>`), else a Zone-relative path. */
    path: string;
}
export interface EntryDescriptor {
    entry: EntryRef;
    state: 'active' | 'unavailable';
    resource?: EntryResource;
    methods: EntryMethods;
    /** Methods the entry allows that the Zone switched off. */
    zone_disabled?: EntryMethod[];
    expires_at?: number;
}
export interface PublicOAuthSource {
    id: string;
    display_name: string;
}
export interface SsoPublicConfig {
    /** Canonical root origin published by the Control Panel. Older Zones omit this field. */
    zone_origin?: string;
    oauth_sources?: PublicOAuthSource[];
    self_register_enabled: boolean;
    did_login_enabled: boolean;
    jump_base_url: string;
}
/** Control Panel registers this invitation to exactly one installed instance or system service. */
export interface ResourceShare {
    invite_id: string;
    issuer: string;
    target: {
        kind: 'system';
        service_id: string;
    } | {
        kind: 'app';
        app_instance_id: string;
    };
    target_url: string;
    resource_id: string;
    sharer: string;
    title: string;
    operations: string[];
    audience: {
        kind: 'directed';
        did: string;
    } | {
        kind: 'open';
    };
    methods: EntryMethods;
    expires_at?: number | null;
}
export { DEFAULT_JUMP_BASE_URL, JUMP_ACTION_PATHS, normalizeZoneHostname, zoneActionUrl, buildJumpUrl } from './invoke';
//# sourceMappingURL=hybrid_sso.d.ts.map