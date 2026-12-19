import { redirect } from '@sveltejs/kit';
import { base } from '$app/paths';
import { env } from '$env/dynamic/public';

/** The shell's pages exist on the office site only (PUBLIC_TEMPLATE_SET=workplace); elsewhere they lead
 *  back to the project library. */
export function workplaceOnly() {
  if (env.PUBLIC_TEMPLATE_SET !== 'workplace') redirect(307, `${base}/`);
}
