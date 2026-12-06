"""Load the unsigned beta temporarily and verify browser-to-desktop translation."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

from selenium import webdriver
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait


def main():
    extension_id = "vocalume@4yuying.github.io"
    options = webdriver.FirefoxOptions()
    options.add_argument("-headless")
    # Deny browser HTTP access while leaving the desktop app free to fetch its model.
    options.set_preference("network.proxy.type", 1)
    options.set_preference("network.proxy.http", "127.0.0.1")
    options.set_preference("network.proxy.http_port", 1)
    options.set_preference("network.proxy.ssl", "127.0.0.1")
    options.set_preference("network.proxy.ssl_port", 1)

    with tempfile.TemporaryDirectory(prefix="vl-firefox-", ignore_cleanup_errors=True) as profile:
        with subprocess.Popen([os.environ["BETA_EXECUTABLE"], "--user-data-dir=" + profile],
                              env={**os.environ, "SKIP_ONBOARDING": "1"}) as app:
            try:
                with webdriver.Firefox(options=options, service=Service(service_args=["--allow-system-access"])) as browser:
                    package = Path("beta-artifacts/vocalume-extension-firefox.xpi").resolve()
                    assert browser.install_addon(str(package), temporary=True) == extension_id
                    with browser.context(browser.CONTEXT_CHROME):
                        browser.execute_script("""
                            const policy = WebExtensionPolicy.getByID(arguments[0]);
                            const tab = gBrowser.addTab(policy.getURL('popup.html'), {
                              triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()
                            });
                            gBrowser.selectedTab = tab;
                        """, extension_id)
                    browser.switch_to.window(browser.window_handles[-1])
                    WebDriverWait(browser, 20).until(
                        lambda driver: driver.execute_script("return typeof browser?.runtime?.sendMessage === 'function'")
                    )
                    print("Firefox", browser.capabilities["browserVersion"], "loaded the 4.7.0 popup", flush=True)
                    browser.command_executor.client_config.timeout = 340
                    browser.set_script_timeout(320)
                    status = browser.execute_async_script("""
                        const done = arguments[0];
                        browser.runtime.sendNativeMessage('org.jtl.companion', {id:1, op:'status'})
                          .then(done, error => done({error:String(error)}));
                    """)
                    print(json.dumps(status), flush=True)
                    assert status.get("ok") and status["result"]["desktopUI"] is True, status
                    result = browser.execute_async_script("""
                        const done = arguments[0];
                        (async () => {
                          const { NativeClient } = await import(browser.runtime.getURL('native-client.mjs'));
                          const client = new NativeClient(browser.runtime);
                          try {
                            const status = await client.request('status');
                            const result = await client.request('translate', {
                              text: 'I installed two mods for the game.', direction: 'en-zh'
                            }, 300000);
                            return { version: browser.runtime.getManifest().version, status, result };
                          } finally { client.close(); }
                        })().then(done, error => done({ error: String(error) }));
                    """)
                    print(json.dumps(result, ensure_ascii=True))
                    assert result.get("version") == "4.7.0", result
                    assert result["status"]["desktopUI"] is True, result
                    answer = result["result"]["text"]
                    assert "模組" in answer and "管理員" not in answer, result
                    greeting = browser.execute_async_script("""
                        const done = arguments[0];
                        browser.runtime.sendMessage({type:'translate', text:'Good thur', direction:'en-zh'})
                          .then(done, error => done({error:String(error)}));
                    """)
                    print(json.dumps(greeting, ensure_ascii=True))
                    assert greeting.get("ok") and greeting.get("text") == "星期四愉快！", greeting
            finally:
                app.terminate()
                app.wait(timeout=20)


if __name__ == "__main__":
    main()
