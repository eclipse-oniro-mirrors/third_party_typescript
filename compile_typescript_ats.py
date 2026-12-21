#!/usr/bin/env python
# coding: utf-8
# Copyright (c) 2026 Huawei Device Co., Ltd.
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

import contextlib
import os
import shutil
import sys
import subprocess
import time

try:
    import fcntl
except ImportError:
    fcntl = None


ATS_TARBALL_NAME = "ohos-typescript-ats.tgz"
ATS_LOCK_NAME = ".ats_build.lock"


@contextlib.contextmanager
def serialized_ats_build(source_path):
    """Serialize pack:ats runs from concurrent toolchain instances.

    This action is instantiated once per toolchain (clang_x64 and
    mingw_x86_64 both reach it via ets2panda/linter:build_linter), and
    every instance runs hereby/esbuild in the same source directory.
    Unserialized runs race on the shared built/ outputs and corrupt
    them (e.g. "Expected exactly one match for __toCommonJS" from the
    Herebyfile post-process reading a partially rewritten bundle). The
    lock covers dependency installation, the pack run and the tarball
    copy. flock is released by the kernel when the holder exits, so an
    interrupted build never leaves a stale lock behind. On platforms
    without fcntl the lock is a no-op and behavior is unchanged.
    """
    if fcntl is None:
        yield
        return
    built_dir = os.path.join(source_path, "built")
    os.makedirs(built_dir, exist_ok=True)
    lock_path = os.path.join(built_dir, ATS_LOCK_NAME)
    lock_fd = os.open(lock_path, os.O_CREAT | os.O_WRONLY, 0o644)
    try:
        try:
            fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            print("another pack:ats run holds %s; waiting..." % lock_path)
            started = time.monotonic()
            fcntl.flock(lock_fd, fcntl.LOCK_EX)
            print("acquired ATS build lock after %.1fs" % (time.monotonic() - started))
        yield
    finally:
        fcntl.flock(lock_fd, fcntl.LOCK_UN)
        os.close(lock_fd)


def ensure_node_modules(source_path):
    """Install npm dependencies (hereby/esbuild) when they are missing.

    `npm ci` is not used: it downloads tarballs from the
    registry.npmjs.org URLs stored in package-lock.json's `resolved`
    fields, which are unreachable on gate agents; only a resolution-based
    `npm install --registry=<internal registry>` works there.
    """
    here_bin = os.path.join(source_path, "node_modules", ".bin", "hereby")
    if os.path.exists(here_bin):
        return
    # Gate/build agents run on an intranet where registry.npmjs.org is
    # unreachable (connect ETIMEDOUT), so npm must use the internal
    # artifactory registry. Same approach and URL as
    # arkcompiler/ets_frontend/ets2panda/linter/build_linter.py.
    cmd = ["npm", "install", "--legacy-peer-deps", "--prefer-offline",
           "--fetch-retries=5", "--no-package-lock", "--no-audit",
           "--no-fund", "--registry",
           "https://repo.huaweicloud.com/repository/npm/"]
    stdout = stderr = b""
    proc = None
    for attempt in range(1, 4):
        if attempt > 1:
            print("retrying %s (attempt %d/3)..." % (" ".join(cmd), attempt))
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE,
                                stdin=subprocess.PIPE, stderr=subprocess.PIPE,
                                cwd=source_path)
        try:
            stdout, stderr = proc.communicate(timeout=3600)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise Exception("`%s` timed out after 3600 seconds" % " ".join(cmd))
        if proc.returncode == 0:
            break
    if proc.returncode != 0 or not os.path.exists(here_bin):
        print(stdout.decode(), stderr.decode())
        raise Exception("`%s` failed: %s"
                        % (" ".join(cmd), stderr.decode()))


def build_ats_tarball(source_path):
    """Always rebuild the ATS variant tarball.

    Re-running `npm run pack:ats` is cheap when the bundles are up to date
    (a few seconds) and guarantees the copied tarball never contains stale
    compiler outputs after source or injection-rule changes. Staleness of
    the action itself is governed by the GN `sources` declaration.
    """
    print("node: %s, npm: %s" % (
        subprocess.check_output(["node", "--version"]).decode().strip(),
        subprocess.check_output(["npm", "--version"]).decode().strip()))
    ensure_node_modules(source_path)
    print("building ATS tarball via `npm run pack:ats`...")
    proc = subprocess.Popen(["npm", "run", "pack:ats"], stdout=subprocess.PIPE,
                            stdin=subprocess.PIPE, stderr=subprocess.PIPE,
                            cwd=source_path)
    stdout, stderr = proc.communicate(timeout=600)
    tarball = os.path.join(source_path, "built", ATS_TARBALL_NAME)
    if proc.returncode != 0 or not os.path.exists(tarball):
        print(stdout.decode(), stderr.decode())
        raise Exception("`npm run pack:ats` failed: %s" % stderr.decode())
    return tarball


def main(args):
    source_path = args[0]
    dest_out_path = args[1]
    with serialized_ats_build(source_path):
        tarball = build_ats_tarball(source_path)
        if not os.path.exists(dest_out_path):
            os.makedirs(dest_out_path)
        shutil.copy(tarball, os.path.join(dest_out_path, ATS_TARBALL_NAME))
        print("copied %s to %s" % (tarball, os.path.join(dest_out_path, ATS_TARBALL_NAME)))


if __name__ == '__main__':
    main(sys.argv[1:])
