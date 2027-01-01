export declare const bundledOrigin: string;
export declare const bundledPage: string;
export declare function validatePort(port: number): number;
export declare function serviceUrl(port: number): string;
export declare function isBundled(url: string | undefined): boolean;
export declare function isService(url: string | undefined, selected: number): boolean;
export declare function canNavigate(url: string, selected: number): boolean;
export declare function isExternal(url: string, selected: number): boolean;
export declare function microphoneRequest(details: { isMainFrame: boolean; requestingUrl: string; mediaTypes?: string[] }, port: number): boolean;
