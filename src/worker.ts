/**
 * Worker entry point. EmDash's worker wraps the Astro app and adds the cron
 * handler for scheduled publishing, co-editing rooms and the plugin bridge.
 */
export {
  EmDashWorker as default,
  EmDashRoom,
  EmDashRoomSite,
  PluginBridge,
} from '@emdash-cms/cloudflare/worker';
