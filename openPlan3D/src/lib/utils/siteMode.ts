import { env } from '$env/dynamic/public';

/** The office showroom (PUBLIC_TEMPLATE_SET=workplace): office furniture only, no Build or Rooms tools,
 *  and the Rockworth look (data-brand="rockworth" on <html>, styled in app.css). */
export const isWorkplace = (): boolean => env.PUBLIC_TEMPLATE_SET === 'workplace';

/** The brand look this site uses, if any. */
export const siteBrand = (): string | null => (isWorkplace() ? 'rockworth' : null);
