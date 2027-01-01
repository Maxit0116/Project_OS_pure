# Atlas Commerce UI Showcase

Self-contained sample repository for **Project OS Pure** Workbench.

Open this folder with Project OS Desktop → **Open Project** to explore every
Stage Radial view with rich, offline sample data. Zero backend, API keys, or
network required.

## Marker

`.projectos/ui-sample-manifest.json` tells Workbench to hydrate all sample
module views. Normal repositories without this file stay completely clean.

## Modules

| Path | Responsibility |
| --- | --- |
| `src/checkout/` | Checkout form + payment intent |
| `src/inventory/` | Stock levels and reservations |
| `src/orders/` | Order lifecycle |
| `src/notifications/` | Customer notification fan-out |
| `src/pricing/` | Price calculator + promotions |
| `src/api/` | Route handlers |
| `src/components/` | Shared UI |
| `src/lib/` | Money / id helpers |
