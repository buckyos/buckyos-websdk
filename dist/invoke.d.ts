export declare const DEFAULT_JUMP_BASE_URL = "https://jump.buckyos.org";
export declare const JUMP_ACTION_PATHS: Readonly<{
    'app.install': "/sysdlg/app_installer";
    'file.saveas': "/sysdlg/saveas";
}>;
export type DialogAction = keyof typeof JUMP_ACTION_PATHS;
export type InvokeAction = DialogAction | 'app.open' | 'dialog.open' | 'share.open' | 'owner.reset';
type Params = Record<string, string>;
export interface Invocation {
    action: InvokeAction;
    params: Params;
    targetHost?: string;
}
export interface JumpOptions {
    targetHost?: string;
    jumpBase?: string;
}
export declare function normalizeZoneHostname(input: string): string | null;
export declare function isDialogAction(action: string): action is DialogAction;
export declare function dialogParams(action: string, source: URLSearchParams): Params;
export declare function zoneActionUrl(hostname: string, action: string): string | null;
export declare function zoneDialogUrl(host: string, action: string, params: Params): string;
export declare function parseInvokeUrl(raw: string): Invocation | undefined;
export declare function formatInvokeUrl(action: string, params: Params, targetHost?: string): string;
export declare function buildJumpUrl(action: string, params: Params, options?: JumpOptions): string;
export declare function jumpToInvoke(raw: string, jumpBase?: string): string;
export declare function invokeToJump(raw: string, jumpBase?: string): string;
export declare function invokeToZoneUrl(raw: string, selectedHost?: string): string;
export declare function zoneUrlToInvoke(raw: string): string;
export {};
//# sourceMappingURL=invoke.d.ts.map