export type AppConfig = {
  host: string;
  port: number;
  apiKey: string;
  nested: {
    region: string;
    token: string;
  };
};

export type ConfigFile = {
  host?: string;
  port?: number;
  apiKey?: string;
  nested?: {
    region?: string;
    token?: string;
  };
};
