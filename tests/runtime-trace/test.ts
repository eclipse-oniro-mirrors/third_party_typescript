/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { strict as assert } from "assert";
import { createTracer, FunctionEvent, Recording } from "../../src/runtime-trace";

function slices(tracer: { stop(): Recording }) {
    const { traceEvents }: Recording = JSON.parse(JSON.stringify(tracer.stop()));
    const events = traceEvents.filter((event): event is FunctionEvent => event.ph === "X");
    for (const event of events) {
        assert.equal(event.pid, process.pid);
        assert(Number.isInteger(event.tid));
        assert(Number.isFinite(event.ts) && event.ts >= 0);
        assert(Number.isFinite(event.dur) && event.dur >= 0);
    }
    return events;
}

function testSync() {
    const tracer = createTracer();
    assert.throws(() => tracer.wrap("", () => {}), TypeError);
    // @ts-expect-error Check runtime validation for untyped callers.
    assert.throws(() => tracer.trace("invalid", null), TypeError);
    const result = { get then() { throw new Error("unexpected then access"); } };
    const obj = {
        value: 3,
        add: tracer.wrap("add", function (this: { value: number }, n: number) {
            return tracer.trace("nested", () => this.value + n);
        }),
    };
    assert.equal(obj.add(4), 7);
    assert.equal(tracer.trace("object", () => result), result);
    const failure = new Error("failure");
    assert.throws(() => tracer.trace("throw", () => { throw failure; }), error => error === failure);
    const events = slices(tracer);
    assert.deepEqual(events.map(e => e.name), ["add", "nested", "object", "throw"]);
    assert.equal(events[1].args.parentId, events[0].args.id);
    assert.equal(events[2].args.parentId, undefined);
    assert.equal(events[3].args.status, "error");
    assert.equal(obj.add(5), 8); // Wrappers remain usable after stopping.
    assert.throws(() => tracer.stop(), /already stopped/);
}

async function testConcurrent() {
    const tracer = createTracer();
    const releases: (() => void)[] = [];
    const work = tracer.wrap("work", async (value: number) => {
        await new Promise<void>(resolve => releases.push(resolve));
        return tracer.trace("after await", () => value);
    });
    const first: Promise<number> = work(1);
    const second = work(2);
    assert.throws(() => tracer.stop(), /active/);
    await new Promise(resolve => setTimeout(resolve, 10));
    releases[0]();
    assert.equal(await first, 1);
    releases[1]();
    assert.equal(await second, 2);
    const failure = new Error("rejected");
    await assert.rejects(tracer.trace("reject", () => Promise.reject(failure)), error => error === failure);

    const [a, b, childA, childB, rejected] = slices(tracer);
    assert.equal(a.name, b.name);
    assert.notEqual(a.tid, b.tid);
    assert.notEqual(a.args.id, b.args.id);
    assert.equal(childA.args.parentId, a.args.id);
    assert.equal(childB.args.parentId, b.args.id);
    assert(a.dur >= 1000); // Microseconds, including the timer wait.
    assert(a.ts <= b.ts && b.ts <= a.ts + a.dur);
    assert(a.ts + a.dur <= b.ts + b.dur);
    assert(childA.ts + childA.dur <= a.ts + a.dur);
    assert(childB.ts + childB.dur <= b.ts + b.dur);
    assert.equal(b.args.status, "ok");
    assert.equal(rejected.args.status, "error");
    assert([a.tid, b.tid].includes(rejected.tid));
}

async function testNested() {
    const { trace, stop } = createTracer();
    const other = createTracer();
    const value = await trace("outer", async (n: number) => {
        await Promise.resolve();
        const result = await trace("inner", async () => other.trace("isolated", () => n));
        return trace("after inner", () => result + 1);
    }, 10);
    assert.equal(value, 11);
    const [outer, inner, after] = slices({ stop });
    assert.equal(inner.args.parentId, outer.args.id);
    assert.equal(after.args.parentId, outer.args.id);
    assert.notEqual(outer.tid, inner.tid);
    assert.equal(slices(other)[0].args.parentId, undefined);
}

async function main() {
    testSync();
    await testConcurrent();
    await testNested();
    console.log("runtime-trace tests passed");
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
