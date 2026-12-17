// Vercel Function: the Nimbus browser server (server/relay.js) with a Chromium build made for serverless hosts.
// Set NIMBUS_BROWSER_KEY in the Vercel project; Nimbus connects to https://<project>.vercel.app/api/browser.
import { chromium } from 'playwright-core';
import serverless from '@sparticuz/chromium';
import { createRelay } from '../server/relay.js';

const { server } = createRelay({ engine: { chromium, executablePath: () => serverless.executablePath(), args: serverless.args } });
export default server;
