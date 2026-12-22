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

import { AsyncLocalStorage } from "async_hooks";
import { types } from "util";

interface TraceEvent {
    name: string;
    pid: number;
    tid: number;
    ts: number;
}

export interface FunctionEvent extends TraceEvent {
    ph: "X";
    cat: "sync" | "async";
    dur: number;
    args: { id: number; parentId?: number; status: "ok" | "error" };
}

interface TrackEvent extends TraceEvent {
    ph: "M";
    name: "thread_name";
    args: { name: string };
}

export interface Recording {
    traceEvents: (FunctionEvent | TrackEvent)[];
}

/** Create an independent, in-memory Chrome Trace Event recording. */
export function createTracer() {
    const context = new AsyncLocalStorage<number>();
    const origin = process.hrtime.bigint();
    const freeTracks: number[] = [];
    let events: FunctionEvent[] | undefined = [];
    let active = 0;
    let lastTrack = 1;

    function invoke<This, Args extends unknown[], Result>(
        name: string,
        fn: (this: This, ...args: Args) => Result,
        receiver: This,
        args: Args,
    ): Result {
        if (!events) return Reflect.apply(fn, receiver, args);

        const id = events.length + 1;
        const start = process.hrtime.bigint();
        const event: FunctionEvent = {
            name, cat: "sync", ph: "X", pid: process.pid, tid: 1,
            ts: Number(start - origin) / 1000, dur: 0,
            args: { id, parentId: context.getStore(), status: "ok" },
        };
        events.push(event);
        active++;

        function finish() {
            event.dur = Number(process.hrtime.bigint() - start) / 1000;
            if (event.tid !== 1) freeTracks.push(event.tid);
            active--;
        }

        function succeed<T>(value: T): T {
            finish();
            return value;
        }

        function fail(error: unknown): never {
            event.args.status = "error";
            finish();
            throw error;
        }

        try {
            const result: Result = context.run(id, () => Reflect.apply(fn, receiver, args));
            if (!types.isPromise(result)) return succeed(result);

            // Crossing durations cannot share a synchronous stack in a trace viewer.
            event.cat = "async";
            event.tid = freeTracks.pop() || ++lastTrack;
            return Promise.prototype.then.call(result, succeed, fail) as Result;
        }
        catch (error) {
            return fail(error);
        }
    }

    function validate(name: string, fn: unknown) {
        if (typeof name !== "string" || !name.trim() || typeof fn !== "function") {
            throw new TypeError("Expected a non-empty trace name and a function");
        }
    }

    /** Trace a single call, including the wait for a returned Promise. */
    function trace<Args extends unknown[], Result>(
        name: string,
        fn: (this: void, ...args: Args) => Result,
        ...args: Args
    ): Result {
        validate(name, fn);
        return invoke(name, fn, /*receiver*/ undefined, args);
    }

    /** Wrap repeated calls without replacing the original function. */
    function wrap<This, Args extends unknown[], Result>(name: string, fn: (this: This, ...args: Args) => Result) {
        validate(name, fn);
        return function (this: This, ...args: Args): Result {
            return invoke(name, fn, this, args);
        };
    }

    /** Finish after all traced calls have settled. Further calls pass through. */
    function stop(): Recording {
        if (!events) throw new Error("Trace already stopped");
        if (active) throw new Error(`Cannot stop trace with ${active} active calls`);
        context.disable();
        const traceEvents: Recording["traceEvents"] = [];
        for (let tid = 1; tid <= lastTrack; tid++) {
            const name = tid === 1 ? "Sync" : `Async ${tid - 1}`;
            traceEvents.push({ ph: "M", name: "thread_name", pid: process.pid, tid, ts: 0, args: { name } });
        }
        const recording = { traceEvents: traceEvents.concat(events) };
        events = undefined;
        return recording;
    }

    return { trace, wrap, stop };
}
