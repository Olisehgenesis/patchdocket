# Checkout webhook fixture

A deliberately small service with relationships that cross pricing, configuration,
provider I/O, webhook dispatch, application wiring, and tests. `scenarios/scenarios.json`
contains patch inputs and human-authored ground truth. Paths are relative to this
fixture root.

The fixture is not the system under evaluation. Evaluators should treat it as an
immutable repository snapshot and apply or analyze each unified diff independently.
