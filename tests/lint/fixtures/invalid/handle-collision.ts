type Client = { value: string }; // expect-handle-name
declare function fakeClient(client: Client): void;
interface Request { value: string } // expect-handle-name
export {};
