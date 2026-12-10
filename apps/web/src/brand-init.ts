// The guild's identity for every element, from the build env (src/brand-env.ts). main.ts imports
// this before @vintage/ui-kit, so the elements read it from their first render.
import { setBrand } from '@vintage/ui-kit/brand';
import { siteBrand } from './brand-env';

export const SITE_BRAND = siteBrand(import.meta.env);

setBrand({
  guildName: SITE_BRAND.guildName,
  botName: SITE_BRAND.botName,
  assistantName: SITE_BRAND.assistantName,
  slashCommand: SITE_BRAND.slashCommand,
  siteUrl: SITE_BRAND.siteUrl,
  timeZone: SITE_BRAND.timeZone,
});
