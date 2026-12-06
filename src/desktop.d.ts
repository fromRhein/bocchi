declare global {
  interface Window {
    bocchiDesktop?: {
      isDesktop?: boolean;
      version?: string;
      openExternal?: (url: string) => void;
      getVersion?: () => Promise<string>;
      online?: {
        connect: (options: {
          clientId: string;
          willTopic: string;
          willPayload?: string;
          keepalive?: number;
        }) => Promise<{ ok: boolean }>;
        subscribe: (topic: string) => void;
        publish: (topic: string, payload: string, retain?: boolean) => void;
        close: () => void;
        onStatus: (callback: (payload: { status: string; broker: string }) => void) => void;
        onMessage: (callback: (payload: { topic: string; payload: string }) => void) => void;
      };
    };
  }
}

export {};