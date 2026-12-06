import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createStudioServer } from "../dist/studio.js";

async function eventually(check, label, attempts = 100) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Browser check timed out: ${label}`);
}

async function listen(server, t) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return server.address().port;
}

async function browserSession(directory, t) {
  const profile = join(directory, "profile");
  const browser = spawn(
    process.env.CHROME_BIN || "google-chrome",
    [
      "--headless=new",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  browser.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
  });
  let spawnError;
  browser.on("error", (error) => {
    spawnError = error;
  });
  const exited = new Promise((resolve) => browser.once("close", resolve));
  t.after(async () => {
    browser.kill();
    await Promise.race([exited, delay(2000)]);
    if (browser.exitCode === null && browser.signalCode === null)
      browser.kill("SIGKILL");
    await Promise.race([exited, delay(2000)]);
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const port = await eventually(
    async () => {
      if (spawnError) throw spawnError;
      if (browser.exitCode !== null || browser.signalCode !== null)
        throw new Error(`Chrome exited before startup: ${stderr}`);
      try {
        return (
          await readFile(join(profile, "DevToolsActivePort"), "utf8")
        ).split("\n")[0];
      } catch {
        return null;
      }
    },
    "Chrome DevTools port",
    300,
  );
  const page = await eventually(
    async () => {
      try {
        const result = await fetch(`http://127.0.0.1:${port}/json/list`, {
          signal: AbortSignal.timeout(1000),
        });
        return (await result.json()).find(
          (target) => target.type === "page" && target.url === "about:blank",
        );
      } catch {
        return null;
      }
    },
    "Chrome blank page",
    200,
  );
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, "open");
  t.after(() => socket.close());
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const response = JSON.parse(data);
    const callback = pending.get(response.id);
    if (callback) {
      pending.delete(response.id);
      callback(response);
    }
  });
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Browser command timed out: ${method}`));
      }, 10000);
      pending.set(id, (response) => {
        clearTimeout(timer);
        if (response.error) reject(new Error(response.error.message));
        else resolve(response.result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ||
          "Browser evaluation failed.",
      );
    }
    return result.result.value;
  }
  return { command, evaluate };
}

test("Studio browser edits, validates, previews and applies only confirmed changes", {
  timeout: 120000,
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "studio-browser-"));
  const csvPath = join(directory, "resources.csv");
  await writeFile(
    csvPath,
    "alias,drive_id,item_id,kind\nreports,drive,item,folder\n",
  );
  const model = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(JSON.parse(body).messages[1].content);
    input.current_policy.resources.assisted = {
      drive_id: "drive",
      item_id: "second-item",
      kind: "file",
    };
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(input.current_policy) },
          },
        ],
      }),
    );
  });
  const modelPort = await listen(model, t);
  let cloudCalls = 0;
  const studio = await listen(
    createStudioServer(
      { port: modelPort, model: "fixture" },
      { model: "fixture", key: "fictional-test-key", requestLimit: 1 },
      async (url, init) => {
        cloudCalls++;
        assert.equal(url, "https://api.openai.com/v1/responses");
        const input = JSON.parse(JSON.parse(init.body).input);
        assert.equal(
          input.current_policy.tenant_id,
          "00000000-0000-4000-8000-000000000001",
        );
        assert.ok(
          Object.hasOwn(input.current_policy.resources, "resource_00001"),
        );
        assert.equal(
          Object.hasOwn(input.current_policy.resources, "reports"),
          false,
        );
        return Response.json({
          status: "completed",
          output: [
            {
              type: "message",
              status: "completed",
              role: "assistant",
              content: [
                {
                  type: "output_text",
                  text: JSON.stringify(input.current_policy),
                },
              ],
            },
          ],
        });
      },
    ),
    t,
  );
  const { command, evaluate } = await browserSession(directory, t);
  const wait = (expression) =>
    eventually(() => evaluate(expression), expression);
  const click = (id) =>
    evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  const edit = (selector, value) =>
    evaluate(`{
    const field = document.querySelector(${JSON.stringify(selector)});
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }`);
  await command("Page.enable");
  const navigation = await command("Page.navigate", {
    url: `http://127.0.0.1:${studio}/`,
  });
  assert.equal(navigation.errorText, undefined);
  await wait(
    'document.readyState === "complete" && document.querySelector("#visual")?.hidden === false',
  );
  await edit("#visual input", "11111111-1111-1111-1111-111111111111");
  await click("validate");
  await wait('!document.querySelector("#export").disabled');
  assert.equal(
    await evaluate('document.querySelector("#cloud-panel").hidden'),
    false,
  );

  const beforeTheme = await evaluate('document.querySelector("#draft").value');
  for (const theme of ["dark", "light", "auto"]) {
    await evaluate(`{
      const select = document.querySelector("#theme");
      select.value = ${JSON.stringify(theme)};
      select.dispatchEvent(new Event("change"));
    }`);
    assert.equal(
      await evaluate("document.documentElement.dataset.theme"),
      theme,
    );
    assert.equal(
      await evaluate('document.querySelector("#draft").value'),
      beforeTheme,
    );
    assert.equal(
      await evaluate('document.querySelector("#export").disabled'),
      false,
    );
    if (theme !== "auto") {
      assert.equal(
        await evaluate("getComputedStyle(document.body).backgroundColor"),
        theme === "dark" ? "rgb(16, 23, 34)" : "rgb(237, 242, 247)",
      );
      assert.equal(
        await evaluate(
          "getComputedStyle(document.documentElement).colorScheme",
        ),
        theme,
      );
    }
  }
  await command("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  });
  assert.equal(
    await evaluate("getComputedStyle(document.body).backgroundColor"),
    "rgb(16, 23, 34)",
  );
  await command("Emulation.setEmulatedMedia", { features: [] });
  await command("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: false,
  });
  assert.equal(
    await evaluate("document.documentElement.scrollWidth <= innerWidth"),
    true,
  );
  assert.equal(
    await evaluate(
      'document.querySelector(".workspace").offsetTop < document.querySelector(".guidance").offsetTop',
    ),
    true,
  );
  await command("Emulation.clearDeviceMetricsOverride");
  assert.equal(
    await evaluate('document.querySelector("#status").dataset.state'),
    "valid",
  );

  const { root } = await command("DOM.getDocument");
  const { nodeId } = await command("DOM.querySelector", {
    nodeId: root.nodeId,
    selector: "#csv-file",
  });
  await command("DOM.setFileInputFiles", { nodeId, files: [csvPath] });
  await click("csv-load");
  await wait('!document.querySelector("#csv-review").disabled');
  await click("csv-review");
  await wait('!document.querySelector("#csv-apply").disabled');
  const resources = () =>
    evaluate('JSON.parse(document.querySelector("#draft").value).resources');
  const disabled = (id) =>
    evaluate(`document.getElementById("${id}").disabled`);
  const hidden = (id) => evaluate(`document.getElementById("${id}").hidden`);
  assert.deepEqual(await resources(), {});
  await evaluate("window.confirm = () => false");
  await click("csv-apply");
  assert.deepEqual(await resources(), {});
  await evaluate("window.confirm = () => true");
  await click("csv-apply");
  assert.equal(await disabled("export"), true);
  assert.equal((await resources()).reports.kind, "folder");

  await click("validate");
  await wait('!document.querySelector("#export").disabled');
  await click("review-example");
  await click("review-run");
  await wait(
    'document.querySelector("#review-output").textContent.includes("invalid_identity")',
  );
  assert.equal(
    await evaluate('document.querySelectorAll("#review-grants table").length'),
    2,
  );
  assert.equal(await hidden("assistant-panel"), false);

  await click("cloud-prepare");
  await wait(
    'document.querySelector("#cloud-source").value.includes("resource_00001")',
  );
  await edit("#cloud-instruction", "Review fictional rules.");
  assert.equal(await disabled("cloud-run"), true);
  await click("cloud-run");
  assert.equal(cloudCalls, 0);
  await click("cloud-consent");
  await click("cloud-run");
  await wait(
    'document.querySelector("#cloud-output").textContent.includes("synthetic_proposal")',
  );
  await wait(
    'document.querySelector("#cloud-model").textContent.includes("Remaining requests: 0")',
  );
  assert.equal(cloudCalls, 1);
  assert.deepEqual(Object.keys(await resources()), ["reports"]);
  await click("cloud-consent");
  assert.equal(await disabled("cloud-run"), true);

  await edit("#assistant-instruction", "Add one fictional file.");
  await click("assistant-consent");
  await click("assistant-run");
  await wait('!document.querySelector("#assistant-apply").disabled');
  assert.equal(Object.hasOwn(await resources(), "assisted"), false);
  await click("assistant-apply");
  assert.equal(await disabled("export"), true);
  assert.equal((await resources()).assisted.kind, "file");
  await click("validate");
  await wait('!document.querySelector("#export").disabled');
  await edit("#visual input", "");
  assert.equal(await disabled("export"), true);
  assert.equal(await hidden("assistant-panel"), true);

  await edit("#visual input", "11111111-1111-1111-1111-111111111111");
  await click("section-Restrictions");
  assert.equal(
    await evaluate(
      'document.querySelector("#section-Restrictions").getAttribute("aria-pressed")',
    ),
    "true",
  );
  await evaluate(
    'document.querySelector("#visual input[type=checkbox]").click()',
  );
  await edit("#visual textarea", "reports");
  await click("validate");
  await wait('!document.querySelector("#export").disabled');
  await edit("#visual textarea", "");
  await click("validate");
  await wait(
    'document.querySelector("#status").textContent.includes("nonempty")',
  );
  assert.equal(await disabled("export"), true);
  const allow = await evaluate(
    'JSON.parse(document.querySelector("#draft").value).restrictions.resources.allow',
  );
  assert.deepEqual(allow, []);
  assert.match(
    await evaluate('document.querySelector("#template-output").textContent'),
    /ENTRA_CLIENT_SECRET_FILE=/,
  );
});
