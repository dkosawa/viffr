export declare function verifyHeaders(text: string): void;
export declare function check(port: number): Promise<void>;
export declare function connectLocal(port: number, start?: (port: number) => Promise<void>, probe?: typeof check): Promise<void>;
