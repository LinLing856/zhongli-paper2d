#!/usr/bin/env python
"""把 zhongli-paper2d 推到 GitHub 并打开 Pages，全程不需要 gh 命令。

用法（token 只走环境变量，不落盘、不进 git 历史）：

    GITHUB_TOKEN=ghp_xxx python publish_github.py
    GITHUB_TOKEN=ghp_xxx python publish_github.py --repo my-name --private

流程：
    1. GET  /user                       -> 拿登录名
    2. POST /user/repos                 -> 建空仓库（已存在则跳过）
    3. git push (main)                  -> 推本地三个提交
    4. POST /repos/:o/:r/pages          -> Pages 源设成 main / root
    5. 轮询 GET /repos/:o/:r/pages      -> 等首次构建，打印访问地址
"""
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

API = "https://api.github.com"
TOKEN = os.environ.get("GITHUB_TOKEN", "").strip()
HERE = os.path.dirname(os.path.abspath(__file__))


def die(msg):
    print("✗ " + msg)
    sys.exit(1)


def api(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method)
    req.add_header("Authorization", "Bearer " + TOKEN)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    req.add_header("User-Agent", "paper2d-publish")
    if data:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            payload = json.loads(raw)
        except Exception:
            payload = {"message": raw[:300].decode("utf-8", "replace")}
        return e.code, payload


def git(*args, token_url=None):
    cmd = ["git", "-C", HERE] + list(args)
    p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    return p


def main():
    if not TOKEN:
        die("没有 token。请用 GITHUB_TOKEN=... 运行。")

    repo, private = "zhongli-paper2d", False
    args = sys.argv[1:]
    for i, a in enumerate(args):
        if a == "--repo" and i + 1 < len(args):
            repo = args[i + 1]
        if a == "--private":
            private = True

    # 1. 身份
    code, me = api("GET", "/user")
    if code != 200:
        die("token 无效或过期（%s）：%s" % (code, me.get("message")))
    owner = me["login"]
    scopes = ""
    print("✓ 登录身份：%s" % owner)

    # 2. 建仓库
    code, r = api("POST", "/user/repos", {
        "name": repo, "private": private, "auto_init": False,
        "description": "岩王契约·尘世闲游 — papercraft 2D 纸艺互动场景",
        "has_issues": False, "has_wiki": False, "has_projects": False,
    })
    if code == 201:
        print("✓ 已新建仓库 %s/%s" % (owner, repo))
    elif code == 422:
        print("· 仓库 %s/%s 已存在，直接推" % (owner, repo))
    else:
        die("建仓库失败（%s）：%s" % (code, r.get("message")))

    full = "%s/%s" % (owner, repo)

    # 3. 推送（token 只在这一次 URL 里出现，写完立刻从 git 配置里消失）
    push_url = "https://x-access-token:%s@github.com/%s.git" % (TOKEN, full)
    p = git("push", "--force", push_url, "HEAD:refs/heads/main")
    if p.returncode != 0:
        die("推送失败：\n%s\n%s" % (p.stdout, p.stderr))
    print("✓ 代码已推送（main）")

    git("remote", "remove", "origin")
    git("remote", "add", "origin", "https://github.com/%s.git" % full)
    print("✓ origin 已指向 https://github.com/%s.git（不含 token）" % full)

    # 4. 开 Pages
    code, pg = api("POST", "/repos/%s/pages" % full, {
        "source": {"branch": "main", "path": "/"},
    })
    if code in (201, 204):
        print("✓ Pages 已开启（main / root）")
    elif code == 409:
        code2, pg2 = api("PUT", "/repos/%s/pages" % full, {
            "source": {"branch": "main", "path": "/"},
        })
        print("· Pages 本来就开着，已确认源为 main / root" if code2 in (200, 204)
              else "· Pages 已存在（%s）：%s" % (code2, pg2.get("message")))
    elif code == 403:
        print("! 开 Pages 被拒（token 缺 Pages 写权限）。代码已经推上去了，"
              "网页上 Settings → Pages 手动选 main / root 即可。")
    else:
        print("! 开 Pages 返回 %s：%s" % (code, pg.get("message")))

    # 5. 等构建
    url = "https://%s.github.io/%s/" % (owner.lower(), repo.lower())
    print("\n地址：%s" % url)
    for i in range(20):
        code, pg = api("GET", "/repos/%s/pages" % full)
        if code == 200:
            url = pg.get("html_url") or url
            st = pg.get("status")
            print("  …构建中 [%s] %ds" % (st, i * 5))
            if st == "built":
                print("\n✓ 上线：%s" % url)
                break
        time.sleep(5)
    else:
        print("\n· 构建还在排队，一两分钟后直接打开：%s" % url)

    print("\n提示：首次打开若仍是一片米色，等 1~2 分钟让 Pages 完成缓存，再硬刷新一次。")


if __name__ == "__main__":
    main()
