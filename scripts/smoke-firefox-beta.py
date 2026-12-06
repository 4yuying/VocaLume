"""Load the unsigned beta temporarily and verify browser-to-desktop translation."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import uuid

from selenium import webdriver
from selenium.webdriver.support.ui import WebDriverWait


def main():
    extension_id = "vocalume@4yuying.github.io"
    internal_id = str(uuid.uuid4())
    options = webdriver.FirefoxOptions()
    options.add_argument("-headless")
    options.set_preference("extensions.webextensions.uuids", json.dumps({extension_id: internal_id}))
    # Deny browser HTTP access while leaving the desktop app free to fetch its model.
    options.set_preference("network.proxy.type", 1)
    options.set_preference("network.proxy.http", "127.0.0.1")
    options.set_preference("network.proxy.http_port", 1)
    options.set_preference("network.proxy.ssl", "127.0.0.1")
    options.set_preference("network.proxy.ssl_port", 1)

    with tempfile.TemporaryDirectory(prefix="vl-firefox-") as profile:
        with subprocess.Popen([os.environ["BETA_EXECUTABLE"], "--user-data-dir=" + profile],
                              env={**os.environ, "SKIP_ONBOARDING": "1"}) as app:
            try:
                with webdriver.Firefox(options=options) as browser:
                    package = Path("beta-artifacts/vocalume-extension-firefox.xpi").resolve()
                    assert browser.install_addon(str(package), temporary=True) == extension_id
                    browser.get(f"moz-extension://{internal_id}/popup.html")
                    WebDriverWait(browser, 20).until(
                        lambda driver: driver.execute_script("return typeof browser?.runtime?.sendMessage === 'function'")
                    )
                    print("Firefox", browser.capabilities["browserVersion"], "loaded the 4.7.0 popup")
                    browser.set_script_timeout(270)
                    result = browser.execute_async_script("""
                        const done = arguments[0];
                        (async () => {
                          const { NativeClient } = await import(browser.runtime.getURL('native-client.mjs'));
                          const client = new NativeClient(browser.runtime);
                          try {
                            const status = await client.request('status');
                            const result = await client.request('translate', {
                              text: 'I installed two mods for the game.', direction: 'en-zh'
                            }, 240000);
                            return { version: browser.runtime.getManifest().version, status, result };
                          } finally { client.close(); }
                        })().then(done, error => done({ error: String(error) }));
                    """)
                    print(json.dumps(result, ensure_ascii=False))
                    assert result.get("version") == "4.7.0", result
                    assert result["status"]["desktopUI"] is True, result
                    answer = result["result"]["text"]
                    assert "模組" in answer and "管理員" not in answer, result
                    greeting = browser.execute_async_script("""
                        const done = arguments[0];
                        browser.runtime.sendMessage({type:'translate', text:'Good thur', direction:'en-zh'})
                          .then(done, error => done({error:String(error)}));
                    """)
                    print(json.dumps(greeting, ensure_ascii=False))
                    assert greeting.get("ok") and greeting.get("text") == "星期四愉快！", greeting
            finally:
                app.terminate()
                app.wait(timeout=20)


if __name__ == "__main__":
    main()
