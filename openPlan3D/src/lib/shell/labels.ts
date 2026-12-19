import type { TranslationKey } from '$lib/i18n';
import type { ProjectStatus, ProjectType } from './projectMeta';

/** Translation keys for a project's type and status (an unset status reads as Draft: every plan starts as one). */
export const typeKey = (type: ProjectType): TranslationKey => (type ? `shell.type.${type}` : 'shell.type.unset') as TranslationKey;
export const statusKey = (status: ProjectStatus): TranslationKey => `shell.status.${status || 'draft'}` as TranslationKey;
