// This file configures the initialization of Sentry on the server.
// The config you add here will be used whenever the server handles a request.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";
import { sentryDataCollection } from "./lib/config/sentry";

if (process.env.APP_ENV !== "local-e2e")
  Sentry.init({
    dsn: "https://6da29c0bb73e98e12801cc0d58a8d8d0@o4508019925712896.ingest.us.sentry.io/4508019929776128",

    // Define how likely traces are sampled. Adjust this value in production, or use tracesSampler for greater control.
    tracesSampleRate: 0.5,
    dataCollection: sentryDataCollection,

    // Setting this option to true will print useful information to the console while you're setting up Sentry.
    debug: false,
  });
