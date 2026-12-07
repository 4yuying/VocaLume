"""Load the packaged Firefox extension temporarily and translate through its background script."""
import json
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait


def main():
    extension_id = "vocalume@4yuying.github.io"
    options = webdriver.FirefoxOptions()
    options.add_argument("-headless")
    with webdriver.Firefox(options=options, service=Service(service_args=["--allow-system-access"])) as browser:
        package = Path("beta-artifacts/vocalume-extension-firefox.xpi").resolve()
        assert browser.install_addon(str(package), temporary=True) == extension_id
        with browser.context(browser.CONTEXT_CHROME):
            browser.execute_script("""
                const policy = WebExtensionPolicy.getByID(arguments[0]);
                gBrowser.selectedTab = gBrowser.addTab(policy.getURL('popup.html'), {
                  triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()
                });
            """, extension_id)
        browser.switch_to.window(browser.window_handles[-1])
        WebDriverWait(browser, 20).until(
            lambda driver: driver.execute_script("return typeof browser?.runtime?.sendMessage === 'function'"))
        assert browser.execute_script("return browser.runtime.getManifest().version") == "4.7.0"
        browser.set_script_timeout(120)
        reply = browser.execute_async_script("""
            const done = arguments[0];
            browser.runtime.sendMessage({type:'translate', text:'Good thur', direction:'en-zh'})
              .then(done, error => done({error:String(error)}));
        """)
        print(json.dumps(reply, ensure_ascii=True))
        assert reply.get("ok") and reply.get("text") == "星期四愉快！", reply


if __name__ == "__main__":
    main()
