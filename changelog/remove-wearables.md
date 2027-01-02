### Removed

- **The reader no longer imports wearable data.** Records you already imported stay private in the app. Open **More → My data** to export or delete them. ([details](docs/WEARABLES.md))
- **App alerts have a general Timers kind in place of rest timers.** If you used rest timers, turn on **Timers** under **More → App alerts**. Apps schedule them with `kind: "timer"`, and `kind: "rest"` is no longer accepted. ([details](docs/ARTIFACT-RUNTIME.md#app-alerts))
