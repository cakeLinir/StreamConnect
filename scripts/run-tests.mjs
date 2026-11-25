import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    readdirSync,
    writeFileSync,
    createWriteStream
} from "node:fs";
import {
    dirname,
    join,
    relative
} from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const root = fileURLToPath(
    new URL("../", import.meta.url)
);

const testsRoot = join(root, "tests");

const categories = [
    "shared",
    "gateway",
    "bridge",
    "local"
];

const automaticCategories = [
    "shared",
    "gateway",
    "bridge"
];

const args = process.argv.slice(2);

let suite = "all";
let listOnly = false;

for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === "--list") {
        listOnly = true;
        continue;
    }

    if (arg === "--suite") {
        suite = args[++i];

        assert.ok(
            categories.includes(suite),
            `Unknown test suite: ${suite}`
        );

        continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
}

function discover(directory) {
    const files = [];

    for (const entry of readdirSync(directory, {
        withFileTypes: true
    })) {
        const absolute = join(directory, entry.name);

        if (entry.isDirectory()) {
            if (entry.name !== "helpers") {
                files.push(...discover(absolute));
            }

            continue;
        }

        if (
            entry.isFile() &&
            entry.name.endsWith(".mjs")
        ) {
            files.push(absolute);
        }
    }

    return files.sort((a, b) =>
        a.localeCompare(b, "en")
    );
}

const inventory = categories.flatMap(category =>
    discover(join(testsRoot, category))
        .map(file => ({
            category,
            file,
            name: relative(root, file)
                .replaceAll("\\", "/")
        }))
);

const selectedCategories =
    suite === "all"
        ? automaticCategories
        : [suite];

const selected = inventory.filter(test =>
    selectedCategories.includes(test.category)
);

console.log("\n=== HKC STREAMCONNECT TEST RUNNER ===");
console.log(`Suite: ${suite}`);
console.log(`Total discovered: ${inventory.length}`);
console.log(`Selected: ${selected.length}`);
console.log("Execution mode: sequential");

if (listOnly) {
    for (const category of categories) {
        const tests = inventory.filter(
            test => test.category === category
        );

        console.log(
            `\n=== ${category.toUpperCase()} (${tests.length}) ===`
        );

        for (const test of tests) {
            console.log(test.name);
        }
    }

    console.log(
        `\nAUTOMATIC_TEST_COUNT: ${
            inventory.filter(test =>
                automaticCategories.includes(test.category)
            ).length
        }`
    );

    console.log(
        `LOCAL_TEST_COUNT: ${
            inventory.filter(test =>
                test.category === "local"
            ).length
        }`
    );

    console.log(`TOTAL_TEST_COUNT: ${inventory.length}`);
    console.log("TEST_INVENTORY_LISTED");

    process.exit(0);
}

assert.ok(
    selected.length > 0,
    "No executable tests selected."
);

if (suite !== "local") {
    const requiredBuilds = [
        "packages/shared/dist/index.js",
        "apps/gateway/dist/index.js",
        "apps/bridge/dist/index.js"
    ];

    for (const file of requiredBuilds) {
        assert.ok(
            existsSync(join(root, file)),
            `Build missing: ${file}`
        );
    }
}

const runId =
    new Date().toISOString()
        .replaceAll(":", "-")
        .replaceAll(".", "-") +
    "-" + randomUUID().slice(0, 8);

const reportRoot = join(
    root,
    ".release",
    "test-results",
    runId
);

mkdirSync(reportRoot, {
    recursive: true
});

const results = [];

const isolatedEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
        !/^(GATEWAY_|BRIDGE_|TWITCH_|STREAMCONNECT_|NODE_ENV$|NODE_OPTIONS$)/i.test(key)
    )
);

const testEnv =
    suite === "local"
        ? { ...process.env }
        : {
            ...isolatedEnv,
            NODE_ENV: "test"
        };

function execute(test) {
    return new Promise(resolve => {
        const started = Date.now();

        const logPath = join(
            reportRoot,
            test.name + ".log"
        );

        mkdirSync(dirname(logPath), {
            recursive: true
        });

        const log = createWriteStream(logPath, {
            flags: "wx"
        });

        let child;
        let spawnError = null;
        let logError = null;

        log.on("error", error => {
            logError = error;
            child?.kill();
        });

        child = spawn(
            process.execPath,
            [test.file],
            {
                cwd: root,
                env: testEnv,
                stdio: [
                    suite === "local"
                        ? "inherit"
                        : "ignore",
                    "pipe",
                    "pipe"
                ],
                windowsHide: true
            }
        );

        child.stdout.on("data", chunk => {
            process.stdout.write(chunk);

            if (!log.destroyed) {
                log.write(chunk);
            }
        });

        child.stderr.on("data", chunk => {
            process.stderr.write(chunk);

            if (!log.destroyed) {
                log.write(chunk);
            }
        });

        child.on("error", error => {
            spawnError = error;
        });

        child.once("close", (code, signal) => {
            function complete() {
                resolve({
                    test: test.name,
                    category: test.category,
                    status:
                        code === 0 &&
                        !spawnError &&
                        !logError
                            ? "PASS"
                            : "FAIL",
                    exitCode: code,
                    signal,
                    error:
                        spawnError?.message ??
                        logError?.message ??
                        null,
                    seconds:
                        (Date.now() - started) / 1000,
                    log: relative(root, logPath)
                        .replaceAll("\\", "/")
                });
            }

            if (log.destroyed) {
                complete();
            } else {
                log.end(complete);
            }
        });
    });
}

const runStarted = Date.now();

function writeReport() {
    const report = {
        suite,
        discovered: inventory.length,
        selected: selected.length,
        completed: results.length,
        passed: results.filter(
            result => result.status === "PASS"
        ).length,
        failed: results.filter(
            result => result.status === "FAIL"
        ).length,
        remaining: selected.length - results.length,
        seconds: (Date.now() - runStarted) / 1000,
        results
    };

    writeFileSync(
        join(reportRoot, "summary.json"),
        JSON.stringify(report, null, 2) + "\n",
        "utf8"
    );

    return report;
}

for (let i = 0; i < selected.length; i++) {
    const test = selected[i];

    console.log(
        `\n=== TEST ${i + 1}/${selected.length}: ${test.name} ===`
    );

    const result = await execute(test);

    results.push(result);

    console.log(
        `TEST_RESULT: ${result.status} | ` +
        `${result.seconds.toFixed(3)}s | ${test.name}`
    );

    writeReport();

    // Stop immediately on failure to avoid cascading
    // failures or port conflicts after incomplete cleanup.
    if (result.status !== "PASS") {
        console.error(
            "REGRESSION_STOPPED_AFTER_FAILURE"
        );

        break;
    }
}

const report = writeReport();

console.log("\n=== FINAL TEST SUMMARY ===");
console.log(`SELECTED: ${report.selected}`);
console.log(`COMPLETED: ${report.completed}`);
console.log(`PASSED: ${report.passed}`);
console.log(`FAILED: ${report.failed}`);
console.log(`NOT_EXECUTED: ${report.remaining}`);
console.log(
    `RUNTIME_SECONDS: ${report.seconds.toFixed(3)}`
);
console.log(`REPORT_DIRECTORY: ${reportRoot}`);

if (
    report.failed > 0 ||
    report.completed !== report.selected
) {
    console.error("TEST_SUITE_FAILED");
    process.exitCode = 1;
} else {
    console.log("TEST_SUITE_PASSED");
}