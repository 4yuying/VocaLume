// SPDX-License-Identifier: GPL-2.0-or-later

#include <obs-module.h>
#include <dlfcn.h>
#include <pthread.h>
#include <string.h>

OBS_DECLARE_MODULE()

MODULE_EXPORT const char *obs_module_name(void)
{
	return "VocaLume OBS Browser Bootstrap";
}

bool obs_module_load(void)
{
	return true;
}

void obs_module_post_load(void)
{
	// Restrict this compatibility module to the OBS build we tested.
	if (strcmp(obs_get_version_string(), "33.0.3") != 0 || !pthread_main_np()) {
		blog(LOG_WARNING, "[vocalume-browser-bootstrap] Skipping unsupported OBS version or thread");
		return;
	}

	obs_module_t *browser = obs_get_module("obs-browser");
	if (!browser) {
		blog(LOG_WARNING, "[vocalume-browser-bootstrap] obs-browser module unavailable");
		return;
	}
	void (*initialize)(void) = (void (*)(void))dlsym(obs_get_module_lib(browser), "obs_browser_initialize");
	if (!initialize) {
		blog(LOG_WARNING, "[vocalume-browser-bootstrap] Browser initializer unavailable");
		return;
	}

	// The built-in initializer is idempotent. Run it before any remote
	// CreateInput request can perform first-use initialization on a worker.
	initialize();
	blog(LOG_INFO, "[vocalume-browser-bootstrap] Browser initializer ran on the main thread");
}
