/* Own a setup/install command and its descendants until it exits or the
 * desktop cancels it. Windows closes our sole job handle on either exit. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdio.h>
#include <wchar.h>

static int failed(const char *operation) {
    fprintf(stderr, "%s failed (Windows error %lu)\n", operation, GetLastError());
    return 1;
}

int main(void) {
    HANDLE job = CreateJobObjectW(NULL, NULL);
    if (!job) return failed("CreateJobObject");

    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation,
                                 &limits, sizeof(limits)))
        return failed("SetInformationJobObject");
    if (!AssignProcessToJobObject(job, GetCurrentProcess()))
        return failed("AssignProcessToJobObject");

    // Pass on Node's quoting for every argument after the helper's own path.
    wchar_t *args = GetCommandLineW();
    if (*args == L'"') {
        args = wcschr(args + 1, L'"');
        if (!args) return 1;
        args++;
    } else {
        args += wcscspn(args, L" \t");
    }
    args += wcsspn(args, L" \t");

    STARTUPINFOW startup = {0};
    startup.cb = sizeof(startup);
    startup.dwFlags = STARTF_USESTDHANDLES;
    startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    startup.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
    startup.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    PROCESS_INFORMATION child;
    if (!CreateProcessW(NULL, args, NULL, NULL, TRUE, CREATE_NO_WINDOW,
                        NULL, NULL, &startup, &child))
        return failed("CreateProcess");
    CloseHandle(child.hThread);
    if (WaitForSingleObject(child.hProcess, INFINITE) != WAIT_OBJECT_0)
        return failed("WaitForSingleObject");
    DWORD code;
    if (!GetExitCodeProcess(child.hProcess, &code)) return failed("GetExitCodeProcess");
    CloseHandle(child.hProcess);
    return (int)code;
}
