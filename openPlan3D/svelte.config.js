import adapter from '@sveltejs/adapter-node';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		adapter: adapter({ out: process.env.BUILD_DIR ?? 'build' }),
		// Optional sub-path hosting, e.g. BASE_PATH=/showroom/plan (empty = site root, the default).
		paths: { base: process.env.BASE_PATH ?? '' }
	}
};

export default config;
