export type ConfigV1 = {
  version: 1;
  name: string;
  port: number;
  features?: string[];
};

export type ConfigV2 = {
  version: 2;
  name: string;
  listen: { host: string; port: number };
  features: { id: string; enabled: boolean }[];
};

export type Config = ConfigV1 | ConfigV2;
