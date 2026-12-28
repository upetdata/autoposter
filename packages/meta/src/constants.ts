import { getEnv } from "@autoposter/config";
import { META_CREATE_CONTENT_TASK, META_PERMISSIONS } from "@autoposter/core";

export const META_OAUTH_DIALOG_BASE = "https://www.facebook.com";
export const META_OAUTH_SCOPES = META_PERMISSIONS;
export const META_CAN_CREATE_CONTENT_TASK = META_CREATE_CONTENT_TASK;
export const META_ACCOUNTS_PAGE_LIMIT = 100;
export const META_ACCOUNTS_PAGE_FIELDS = "id,name,picture,tasks,access_token";
export const META_PAGE_INFO_FIELDS = "id,name,tasks,picture";

export interface MetaOAuthConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
  graphVersion: string;
}

/** Konfigurasi OAuth Meta dari env terpusat (web). Tidak pernah dicetak ke log. */
export function getMetaOAuthConfig(): MetaOAuthConfig {
  const common = getEnv("common");
  const web = getEnv("web");
  return {
    appId: common.META_APP_ID,
    appSecret: common.META_APP_SECRET,
    redirectUri: web.META_REDIRECT_URI,
    graphVersion: common.META_GRAPH_VERSION,
  };
}
