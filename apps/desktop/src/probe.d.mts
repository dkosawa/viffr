export declare function verifyHeaders(text: string): void;
export declare function check(port: number): Promise<void>;
export declare function connectLocal(port: number, start?: (port: number) => Promise<void>, probe?: typeof check,
  upgrade?: (port: number, running: boolean) => Promise<boolean>): Promise<void>;
