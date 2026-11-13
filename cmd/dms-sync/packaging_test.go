package main

// Tests for the per-OS service installers in packaging/. The Linux and macOS
// installers are shell scripts; they are exercised here for real, installing
// under a throwaway DESTDIR with --no-start so no service manager is touched.
// The Windows installer cannot run on this platform; see
// TestInstallWindows_IsAsciiAndHasNoKeyOnTheCommandLine.

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

const (
	testWS     = "aaaa1111-2222-4333-8444-555566667777"
	testDevice = "3f2a9c1e-1111-4222-8333-444455556666"
	testKey    = "vdms_Abc123Def456Ghi789Jkl012Mno345Pqr678Stu901Vwx234"
)

type scriptRun struct {
	out  string
	code int
}

func runScript(t *testing.T, script string, env []string, args ...string) scriptRun {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("shell installers are not exercised on windows")
	}
	bash, err := exec.LookPath("bash")
	if err != nil {
		t.Skip("bash not available")
	}
	path := filepath.Join("packaging", script)
	// Tests that expect a refusal must not pass merely because the script is
	// missing (bash would exit non-zero for that too).
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("installer missing: %v", err)
	}
	cmd := exec.Command(bash, append([]string{path}, args...)...)
	// A clean environment: nothing inherited that could satisfy the key prompt.
	cmd.Env = append([]string{"PATH=" + os.Getenv("PATH"), "HOME=" + t.TempDir()}, env...)
	var buf bytes.Buffer
	cmd.Stdout, cmd.Stderr = &buf, &buf
	err = cmd.Run()
	code := 0
	if ee, ok := err.(*exec.ExitError); ok {
		code = ee.ExitCode()
	} else if err != nil {
		t.Fatalf("running %s: %v", script, err)
	}
	return scriptRun{out: buf.String(), code: code}
}

func currentUser(t *testing.T) string {
	t.Helper()
	u, err := user.Current()
	if err != nil {
		t.Fatal(err)
	}
	if u.Uid == "0" {
		// The Linux installer refuses to run the agent as root; CI containers
		// often run tests as root, so stand in an unprivileged account.
		return "nobody"
	}
	return u.Username
}

// fakeBinary stands in for the dms-sync executable the installer copies.
func fakeBinary(t *testing.T) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "dms-sync")
	if err := os.WriteFile(p, []byte("#!/bin/sh\necho fake\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func readFile(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatalf("read %s: %v", p, err)
	}
	return string(b)
}

func mode(t *testing.T, p string) os.FileMode {
	t.Helper()
	fi, err := os.Stat(p)
	if err != nil {
		t.Fatalf("stat %s: %v", p, err)
	}
	return fi.Mode().Perm()
}

// ---- Linux (systemd) -------------------------------------------------------

func linuxArgs(t *testing.T, root, mirror string, extra ...string) []string {
	t.Helper()
	return append([]string{
		"--base", "https://dms.example.com",
		"--workspace", testWS,
		"--device-id", testDevice,
		"--dir", mirror,
		"--user", currentUser(t),
		"--binary", fakeBinary(t),
		"--no-start",
	}, extra...)
}

func TestInstallLinux_RequiresItsArguments(t *testing.T) {
	r := runScript(t, "install-linux.sh", []string{"DMS_SYNC_KEY=" + testKey})
	if r.code == 0 {
		t.Fatalf("expected failure without arguments, got success:\n%s", r.out)
	}
	for _, flag := range []string{"--base", "--workspace", "--device-id", "--dir"} {
		if !strings.Contains(r.out, flag) {
			t.Errorf("error output should name %s:\n%s", flag, r.out)
		}
	}
}

func TestInstallLinux_WithoutKeyFailsInsteadOfPrompting(t *testing.T) {
	root, mirror := t.TempDir(), "/srv/sedoc"
	r := runScript(t, "install-linux.sh", []string{"DESTDIR=" + root}, linuxArgs(t, root, mirror)...)
	if r.code == 0 {
		t.Fatalf("expected failure without DMS_SYNC_KEY:\n%s", r.out)
	}
	if !strings.Contains(r.out, "DMS_SYNC_KEY") {
		t.Errorf("error should say how to supply the key:\n%s", r.out)
	}
	if _, err := os.Stat(filepath.Join(root, "etc", "dms-sync")); err == nil {
		t.Error("nothing should be written when the key is missing")
	}
}

func TestInstallLinux_RejectsAKeyThatIsNotAnApiKey(t *testing.T) {
	root := t.TempDir()
	r := runScript(t, "install-linux.sh", []string{"DESTDIR=" + root, "DMS_SYNC_KEY=hunter2"},
		linuxArgs(t, root, "/srv/sedoc")...)
	if r.code == 0 || !strings.Contains(r.out, "vdms_") {
		t.Fatalf("a key without the vdms_ prefix must be refused (code %d):\n%s", r.code, r.out)
	}
}

func TestInstallLinux_RefusesAKeyOnTheCommandLine(t *testing.T) {
	root := t.TempDir()
	r := runScript(t, "install-linux.sh", []string{"DESTDIR=" + root},
		linuxArgs(t, root, "/srv/sedoc", "--key", testKey)...)
	if r.code == 0 {
		t.Fatalf("--key must not be accepted (it would sit in shell history and the process list):\n%s", r.out)
	}
}

func TestInstallLinux_WritesBinaryConfigAndUnit(t *testing.T) {
	root := t.TempDir()
	mirror := "/srv/sedoc"
	r := runScript(t, "install-linux.sh", []string{"DESTDIR=" + root, "DMS_SYNC_KEY=" + testKey},
		linuxArgs(t, root, mirror, "--interval", "30s")...)
	if r.code != 0 {
		t.Fatalf("install failed (%d):\n%s", r.code, r.out)
	}

	bin := filepath.Join(root, "usr/local/bin/dms-sync")
	if m := mode(t, bin); m&0o111 == 0 {
		t.Errorf("binary %s is not executable (%v)", bin, m)
	}

	env := filepath.Join(root, "etc/dms-sync/dms-sync.env")
	if m := mode(t, env); m != 0o600 {
		t.Errorf("env file mode = %v, want 0600 (it holds the API key)", m)
	}
	body := readFile(t, env)
	for _, want := range []string{
		"DMS_SYNC_KEY=" + testKey,
		"DMS_SYNC_BASE=https://dms.example.com",
		"DMS_SYNC_WORKSPACE=" + testWS,
		"DMS_SYNC_DEVICE_ID=" + testDevice,
	} {
		if !strings.Contains(body, want+"\n") {
			t.Errorf("env file missing %q:\n%s", want, body)
		}
	}

	unit := readFile(t, filepath.Join(root, "etc/systemd/system/dms-sync.service"))
	for _, want := range []string{
		"User=" + currentUser(t),
		"EnvironmentFile=/etc/dms-sync/dms-sync.env", // the real path, never the DESTDIR one
		`ExecStart=/usr/local/bin/dms-sync -dir "/srv/sedoc" -interval 30s`,
		"Restart=always",
		"WantedBy=multi-user.target",
	} {
		if !strings.Contains(unit, want) {
			t.Errorf("unit missing %q:\n%s", want, unit)
		}
	}
	if strings.Contains(unit, testKey) || strings.Contains(unit, root) {
		t.Errorf("unit must hold neither the key nor the staging root:\n%s", unit)
	}

	if _, err := os.Stat(filepath.Join(root, "srv/sedoc")); err != nil {
		t.Errorf("mirror directory was not created: %v", err)
	}
}

func TestInstallLinux_QuotesAMirrorPathWithSpaces(t *testing.T) {
	root := t.TempDir()
	r := runScript(t, "install-linux.sh", []string{"DESTDIR=" + root, "DMS_SYNC_KEY=" + testKey},
		linuxArgs(t, root, "/srv/My Documents/sedoc")...)
	if r.code != 0 {
		t.Fatalf("install failed (%d):\n%s", r.code, r.out)
	}
	unit := readFile(t, filepath.Join(root, "etc/systemd/system/dms-sync.service"))
	if !strings.Contains(unit, `-dir "/srv/My Documents/sedoc"`) {
		t.Errorf("path with spaces must be quoted in ExecStart:\n%s", unit)
	}
}

func TestInstallLinux_RejectsMirrorPathsSystemdWouldMisread(t *testing.T) {
	for name, dir := range map[string]string{
		"relative":     "sedoc",
		"percent":      "/srv/100%sedoc", // systemd specifier
		"dollar":       "/srv/$HOME/sedoc",
		"double-quote": `/srv/"sedoc`,
		"backslash":    `/srv/se\doc`,
	} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			r := runScript(t, "install-linux.sh", []string{"DESTDIR=" + root, "DMS_SYNC_KEY=" + testKey},
				linuxArgs(t, root, dir)...)
			if r.code == 0 {
				t.Fatalf("--dir %q should be refused:\n%s", dir, r.out)
			}
			if _, err := os.Stat(filepath.Join(root, "etc")); err == nil {
				t.Errorf("nothing should be written for a refused --dir")
			}
		})
	}
}

func TestInstallLinux_ReinstallReplacesConfig(t *testing.T) {
	root := t.TempDir()
	env := []string{"DESTDIR=" + root, "DMS_SYNC_KEY=" + testKey}
	args := linuxArgs(t, root, "/srv/sedoc")
	if r := runScript(t, "install-linux.sh", env, args...); r.code != 0 {
		t.Fatal(r.out)
	}
	newKey := "vdms_ZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZz"
	if r := runScript(t, "install-linux.sh", []string{"DESTDIR=" + root, "DMS_SYNC_KEY=" + newKey}, args...); r.code != 0 {
		t.Fatal(r.out)
	}
	body := readFile(t, filepath.Join(root, "etc/dms-sync/dms-sync.env"))
	if !strings.Contains(body, newKey) || strings.Contains(body, testKey) {
		t.Errorf("re-running must replace the key, not append:\n%s", body)
	}
	if strings.Count(body, "DMS_SYNC_KEY=") != 1 {
		t.Errorf("env file should have exactly one key line:\n%s", body)
	}
}

func TestInstallLinux_UninstallRemovesServiceButKeepsTheMirror(t *testing.T) {
	root := t.TempDir()
	env := []string{"DESTDIR=" + root, "DMS_SYNC_KEY=" + testKey}
	args := linuxArgs(t, root, "/srv/sedoc")
	if r := runScript(t, "install-linux.sh", env, args...); r.code != 0 {
		t.Fatal(r.out)
	}
	keep := filepath.Join(root, "srv/sedoc/important.txt")
	if err := os.WriteFile(keep, []byte("user data"), 0o644); err != nil {
		t.Fatal(err)
	}

	r := runScript(t, "install-linux.sh", []string{"DESTDIR=" + root}, "--uninstall", "--no-start")
	if r.code != 0 {
		t.Fatalf("uninstall failed (%d):\n%s", r.code, r.out)
	}
	for _, gone := range []string{
		"etc/systemd/system/dms-sync.service",
		"etc/dms-sync/dms-sync.env",
		"usr/local/bin/dms-sync",
	} {
		if _, err := os.Stat(filepath.Join(root, gone)); err == nil {
			t.Errorf("%s should have been removed", gone)
		}
	}
	if readFile(t, keep) != "user data" {
		t.Error("uninstall must never touch the mirror folder")
	}
}

// ---- macOS (launchd) --------------------------------------------------------

func macArgs(t *testing.T, mirror string, extra ...string) []string {
	t.Helper()
	return append([]string{
		"--base", "https://dms.example.com",
		"--workspace", testWS,
		"--device-id", testDevice,
		"--dir", mirror,
		"--binary", fakeBinary(t),
		"--no-start",
	}, extra...)
}

// plistJSON parses a property list with a real parser (python's plistlib) so a
// malformed or mis-escaped file fails here rather than on a client's Mac.
func plistJSON(t *testing.T, path string) map[string]any {
	t.Helper()
	py, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not available to parse the plist")
	}
	out, err := exec.Command(py, "-I", "-c",
		"import plistlib,sys,json; print(json.dumps(plistlib.load(open(sys.argv[1],'rb'))))", path).CombinedOutput()
	if err != nil {
		t.Fatalf("plist does not parse: %v\n%s\n%s", err, out, readFile(t, path))
	}
	var m map[string]any
	if err := json.Unmarshal(out, &m); err != nil {
		t.Fatalf("decode: %v\n%s", err, out)
	}
	return m
}

func TestInstallMacos_RequiresItsArguments(t *testing.T) {
	r := runScript(t, "install-macos.sh", []string{"DMS_SYNC_KEY=" + testKey})
	if r.code == 0 {
		t.Fatalf("expected failure without arguments:\n%s", r.out)
	}
	for _, flag := range []string{"--base", "--workspace", "--device-id", "--dir"} {
		if !strings.Contains(r.out, flag) {
			t.Errorf("error output should name %s:\n%s", flag, r.out)
		}
	}
}

func TestInstallMacos_KeyHandling(t *testing.T) {
	home := t.TempDir()
	mirror := filepath.Join(home, "SeDoc")

	r := runScript(t, "install-macos.sh", []string{"HOME=" + home}, macArgs(t, mirror)...)
	if r.code == 0 || !strings.Contains(r.out, "DMS_SYNC_KEY") {
		t.Errorf("no key: want a refusal naming DMS_SYNC_KEY (code %d):\n%s", r.code, r.out)
	}
	r = runScript(t, "install-macos.sh", []string{"HOME=" + home, "DMS_SYNC_KEY=hunter2"}, macArgs(t, mirror)...)
	if r.code == 0 || !strings.Contains(r.out, "vdms_") {
		t.Errorf("bad key: want a refusal mentioning vdms_ (code %d):\n%s", r.code, r.out)
	}
	r = runScript(t, "install-macos.sh", []string{"HOME=" + home}, macArgs(t, mirror, "--key", testKey)...)
	if r.code == 0 || !strings.Contains(r.out, "--key") {
		t.Errorf("--key on the command line must be refused (code %d):\n%s", r.code, r.out)
	}
	if _, err := os.Stat(filepath.Join(home, "Library")); err == nil {
		t.Error("nothing should be written when validation fails")
	}
}

func TestInstallMacos_WritesAValidPlistAndBinary(t *testing.T) {
	home := t.TempDir()
	mirror := filepath.Join(home, "Documents", "SeDoc Mirror") // a space on purpose
	r := runScript(t, "install-macos.sh", []string{"HOME=" + home, "DMS_SYNC_KEY=" + testKey},
		macArgs(t, mirror, "--interval", "1m")...)
	if r.code != 0 {
		t.Fatalf("install failed (%d):\n%s", r.code, r.out)
	}

	plist := filepath.Join(home, "Library/LaunchAgents/com.sedoc.dms-sync.plist")
	if m := mode(t, plist); m != 0o600 {
		t.Errorf("plist mode = %v, want 0600 (it holds the API key)", m)
	}
	p := plistJSON(t, plist)

	if p["Label"] != "com.sedoc.dms-sync" {
		t.Errorf("Label = %v", p["Label"])
	}
	if p["RunAtLoad"] != true || p["KeepAlive"] != true {
		t.Errorf("agent must start at login and be kept alive: %v", p)
	}
	bin := filepath.Join(home, "Library/Application Support/SeDoc/dms-sync")
	args, _ := p["ProgramArguments"].([]any)
	wantArgs := []any{bin, "-dir", mirror, "-interval", "1m"}
	if len(args) != len(wantArgs) {
		t.Fatalf("ProgramArguments = %v, want %v", args, wantArgs)
	}
	for i := range wantArgs {
		if args[i] != wantArgs[i] {
			t.Errorf("ProgramArguments[%d] = %v, want %v", i, args[i], wantArgs[i])
		}
	}
	envs, _ := p["EnvironmentVariables"].(map[string]any)
	for k, v := range map[string]string{
		"DMS_SYNC_KEY":       testKey,
		"DMS_SYNC_BASE":      "https://dms.example.com",
		"DMS_SYNC_WORKSPACE": testWS,
		"DMS_SYNC_DEVICE_ID": testDevice,
	} {
		if envs[k] != v {
			t.Errorf("EnvironmentVariables[%s] = %v, want %v", k, envs[k], v)
		}
	}
	for _, a := range args {
		if strings.Contains(a.(string), testKey) {
			t.Error("the key must not be a program argument")
		}
	}
	if m := mode(t, bin); m&0o111 == 0 {
		t.Errorf("binary %s is not executable", bin)
	}
	if _, err := os.Stat(mirror); err != nil {
		t.Errorf("mirror folder not created: %v", err)
	}
}

func TestInstallMacos_EscapesXmlSpecialCharacters(t *testing.T) {
	home := t.TempDir()
	r := runScript(t, "install-macos.sh", []string{"HOME=" + home, "DMS_SYNC_KEY=" + testKey},
		macArgs(t, filepath.Join(home, "a&b <sync>"), "--base", "https://dms.example.com/?a=1&b=2")...)
	// macArgs already sets --base; the later one wins in the script's parser.
	if r.code != 0 {
		t.Fatalf("install failed (%d):\n%s", r.code, r.out)
	}
	p := plistJSON(t, filepath.Join(home, "Library/LaunchAgents/com.sedoc.dms-sync.plist"))
	envs, _ := p["EnvironmentVariables"].(map[string]any)
	if envs["DMS_SYNC_BASE"] != "https://dms.example.com/?a=1&b=2" {
		t.Errorf("DMS_SYNC_BASE round-trip = %v", envs["DMS_SYNC_BASE"])
	}
	args, _ := p["ProgramArguments"].([]any)
	if args[2] != filepath.Join(home, "a&b <sync>") {
		t.Errorf("mirror path round-trip = %v", args[2])
	}
}

func TestInstallMacos_UninstallKeepsTheMirror(t *testing.T) {
	home := t.TempDir()
	mirror := filepath.Join(home, "SeDoc")
	env := []string{"HOME=" + home, "DMS_SYNC_KEY=" + testKey}
	if r := runScript(t, "install-macos.sh", env, macArgs(t, mirror)...); r.code != 0 {
		t.Fatal(r.out)
	}
	keep := filepath.Join(mirror, "important.txt")
	if err := os.WriteFile(keep, []byte("user data"), 0o644); err != nil {
		t.Fatal(err)
	}

	r := runScript(t, "install-macos.sh", []string{"HOME=" + home}, "--uninstall", "--no-start")
	if r.code != 0 {
		t.Fatalf("uninstall failed (%d):\n%s", r.code, r.out)
	}
	for _, gone := range []string{
		"Library/LaunchAgents/com.sedoc.dms-sync.plist",
		"Library/Application Support/SeDoc/dms-sync",
	} {
		if _, err := os.Stat(filepath.Join(home, gone)); err == nil {
			t.Errorf("%s should have been removed", gone)
		}
	}
	if readFile(t, keep) != "user data" {
		t.Error("uninstall must never touch the mirror folder")
	}
}

// ---- Windows (scheduled task) -----------------------------------------------

// The Windows installer cannot be executed on this platform, so only what can be
// checked statically is: the properties whose violation has bitten PowerShell
// 5.1 installers before (a non-ASCII byte in a BOM-less script is read as the
// ANSI code page) and the security requirement that the API key never be a
// parameter.
func TestInstallWindows_IsAsciiAndHasNoKeyOnTheCommandLine(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("packaging", "install-windows.ps1"))
	if err != nil {
		t.Fatalf("installer missing: %v", err)
	}
	for i, c := range b {
		if c > 0x7e || (c < 0x20 && c != '\n' && c != '\r' && c != '\t') {
			t.Fatalf("non-ASCII/control byte 0x%02x at offset %d: PowerShell 5.1 reads BOM-less files as the ANSI code page", c, i)
		}
	}
	src := string(b)

	paramBlock := src[strings.Index(src, "param("):]
	paramBlock = paramBlock[:strings.Index(paramBlock, "\n)")]
	if strings.Contains(strings.ToLower(paramBlock), "key") {
		t.Errorf("the API key must not be a parameter (it would land in history and the process list):\n%s", paramBlock)
	}
	for _, need := range []string{
		"DMS_SYNC_KEY",    // env var source
		"Read-Host",       // prompt fallback
		"-AsSecureString", // never echoed
		"Register-ScheduledTask",
		"icacls", // key file locked to the installing user
		"vdms_",  // key sanity check
	} {
		if !strings.Contains(src, need) {
			t.Errorf("installer should contain %q", need)
		}
	}
	// PowerShell 7-only syntax breaks the stock Windows PowerShell 5.1.
	for _, bad := range []string{"-AsHashtable", " ?? ", "?.", "&& ", " || "} {
		if strings.Contains(src, bad) {
			t.Errorf("PowerShell-7-only construct %q in an installer that must run on 5.1", bad)
		}
	}
}

// ---- release archives ---------------------------------------------------------

// repoRoot is two levels up from this package.
func repoRoot(t *testing.T) string {
	t.Helper()
	abs, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	return abs
}

func runRelease(t *testing.T, env []string, args ...string) scriptRun {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("release script is a bash script")
	}
	script := filepath.Join(repoRoot(t), "scripts", "release-dms-sync.sh")
	if _, err := os.Stat(script); err != nil {
		t.Fatalf("release script missing: %v", err)
	}
	cmd := exec.Command("bash", append([]string{script}, args...)...)
	cmd.Env = append(os.Environ(), env...)
	var buf bytes.Buffer
	cmd.Stdout, cmd.Stderr = &buf, &buf
	code := 0
	if err := cmd.Run(); err != nil {
		ee, ok := err.(*exec.ExitError)
		if !ok {
			t.Fatal(err)
		}
		code = ee.ExitCode()
	}
	return scriptRun{out: buf.String(), code: code}
}

func tarNames(t *testing.T, archive string) []string {
	t.Helper()
	out, err := exec.Command("tar", "-tzf", archive).Output()
	if err != nil {
		t.Fatalf("tar -tzf %s: %v", archive, err)
	}
	return strings.Fields(string(out))
}

func TestRelease_BuildsAnArchivePerTargetWithTheRightInstaller(t *testing.T) {
	if testing.Short() {
		t.Skip("cross-compiles; skipped with -short")
	}
	out := t.TempDir()
	r := runRelease(t, []string{"OUT_DIR=" + out, "TARGETS=linux/amd64 darwin/arm64 windows/amd64"}, "v9.9.9-test")
	if r.code != 0 {
		t.Fatalf("release failed (%d):\n%s", r.code, r.out)
	}

	linux := filepath.Join(out, "dms-sync_v9.9.9-test_linux_amd64.tar.gz")
	names := strings.Join(tarNames(t, linux), " ")
	for _, want := range []string{"/dms-sync", "/install-linux.sh", "/README.md"} {
		if !strings.Contains(names, want) {
			t.Errorf("linux archive missing %s: %s", want, names)
		}
	}
	for _, unwanted := range []string{"install-macos.sh", "install-windows.ps1", ".exe"} {
		if strings.Contains(names, unwanted) {
			t.Errorf("linux archive should not contain %s: %s", unwanted, names)
		}
	}

	mac := strings.Join(tarNames(t, filepath.Join(out, "dms-sync_v9.9.9-test_macos_arm64.tar.gz")), " ")
	if !strings.Contains(mac, "/install-macos.sh") || strings.Contains(mac, "install-linux.sh") {
		t.Errorf("macos archive should carry only install-macos.sh: %s", mac)
	}

	// Windows ships as a zip with dms-sync.exe and the PowerShell installer.
	py, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not available to list the zip")
	}
	zipList, err := exec.Command(py, "-I", "-c",
		"import zipfile,sys; print('\\n'.join(zipfile.ZipFile(sys.argv[1]).namelist()))",
		filepath.Join(out, "dms-sync_v9.9.9-test_windows_amd64.zip")).CombinedOutput()
	if err != nil {
		t.Fatalf("zip: %v\n%s", err, zipList)
	}
	for _, want := range []string{"/dms-sync.exe", "/install-windows.ps1", "/README.md"} {
		if !strings.Contains(string(zipList), want) {
			t.Errorf("windows zip missing %s:\n%s", want, zipList)
		}
	}

	// SHA256SUMS must verify against the files it lists.
	sums := exec.Command("sha256sum", "-c", "SHA256SUMS")
	sums.Dir = out
	if b, err := sums.CombinedOutput(); err != nil {
		t.Errorf("SHA256SUMS does not verify: %v\n%s", err, b)
	}
}

func TestRelease_LinuxBinaryReportsTheStampedVersion(t *testing.T) {
	if testing.Short() || runtime.GOOS != "linux" || runtime.GOARCH != "amd64" {
		t.Skip("runs the freshly built linux/amd64 binary")
	}
	out := t.TempDir()
	if r := runRelease(t, []string{"OUT_DIR=" + out, "TARGETS=linux/amd64"}, "v1.2.3-test"); r.code != 0 {
		t.Fatalf("release failed:\n%s", r.out)
	}
	x := t.TempDir()
	if b, err := exec.Command("tar", "-xzf", filepath.Join(out, "dms-sync_v1.2.3-test_linux_amd64.tar.gz"), "-C", x).CombinedOutput(); err != nil {
		t.Fatalf("extract: %v\n%s", err, b)
	}
	bin := filepath.Join(x, "dms-sync_v1.2.3-test_linux_amd64", "dms-sync")
	got, err := exec.Command(bin, "-version").CombinedOutput()
	if err != nil {
		t.Fatalf("running %s: %v\n%s", bin, err, got)
	}
	if !strings.HasPrefix(string(got), "dms-sync v1.2.3-test (") {
		t.Errorf("-version = %q, want it stamped with v1.2.3-test", got)
	}
}

func TestRelease_RefusesAnUnsafeVersionString(t *testing.T) {
	out := t.TempDir()
	r := runRelease(t, []string{"OUT_DIR=" + out, "TARGETS=linux/amd64"}, "../../etc")
	if r.code == 0 {
		t.Fatalf("a version containing path separators must be refused:\n%s", r.out)
	}
}
