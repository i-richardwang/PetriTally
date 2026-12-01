/* Probe all present display adapters, including a laptop's secondary GPU.
 * Query the system CUDA driver without depending on an installed toolkit. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <setupapi.h>
#include <stdio.h>
#include <wchar.h>

typedef int (WINAPI *CudaInit)(unsigned);
typedef int (WINAPI *CudaQuery)(int *);
typedef int (WINAPI *CudaGet)(int *, int);
typedef int (WINAPI *CudaAttribute)(int *, int, int);
// CUdevice_attribute values from the CUDA Driver API.
enum { COMPUTE_CAPABILITY_MAJOR = 75, COMPUTE_CAPABILITY_MINOR = 76 };

static int has_nvidia(void) {
    const GUID display = {0x4d36e968, 0xe325, 0x11ce,
                          {0xbf, 0xc1, 0x08, 0x00, 0x2b, 0xe1, 0x03, 0x18}};
    HDEVINFO list = SetupDiGetClassDevsW(&display, NULL, NULL, DIGCF_PRESENT);
    if (list == INVALID_HANDLE_VALUE) return -1;
    SP_DEVINFO_DATA dev = {0};
    dev.cbSize = sizeof(dev);
    int found = 0;
    for (DWORD index = 0; ; index++) {
        if (!SetupDiEnumDeviceInfo(list, index, &dev)) {
            if (GetLastError() != ERROR_NO_MORE_ITEMS) found = -1;
            break;
        }
        WCHAR id[256];
        if (!SetupDiGetDeviceInstanceIdW(list, &dev, id, 256, NULL)) {
            found = -1;
            break;
        }
        if (_wcsnicmp(id, L"PCI\\VEN_10DE&", 13) == 0) {
            found = 1;
            break;
        }
    }
    SetupDiDestroyDeviceInfoList(list);
    return found;
}

static int write_capabilities(HMODULE dll, int *driver) {
    CudaInit init = (CudaInit)(void *)GetProcAddress(dll, "cuInit");
    CudaQuery version = (CudaQuery)(void *)GetProcAddress(dll, "cuDriverGetVersion");
    CudaQuery count = (CudaQuery)(void *)GetProcAddress(dll, "cuDeviceGetCount");
    CudaGet get = (CudaGet)(void *)GetProcAddress(dll, "cuDeviceGet");
    CudaAttribute attribute = (CudaAttribute)(void *)GetProcAddress(dll, "cuDeviceGetAttribute");
    int devices;
    if (!init || !version || !count || !get || !attribute || init(0) != 0 ||
        version(driver) != 0 || count(&devices) != 0) return 0;

    const char *separator = "";
    for (int i = 0; i < devices; i++) {
        int device, major, minor;
        if (get(&device, i) == 0 &&
            attribute(&major, COMPUTE_CAPABILITY_MAJOR, device) == 0 &&
            attribute(&minor, COMPUTE_CAPABILITY_MINOR, device) == 0) {
            printf("%s%d", separator, major * 10 + minor);
            separator = ",";
        }
    }
    return devices;
}

int main(void) {
    int driver = 0;
    HMODULE dll = LoadLibraryExW(L"nvcuda.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
    fputs("{\"capabilities\":[", stdout);
    int devices = dll ? write_capabilities(dll, &driver) : 0;
    if (dll) FreeLibrary(dll);

    int nvidia = devices > 0 ? 1 : has_nvidia();
    if (nvidia < 0) {
        fputs("Could not enumerate Windows display adapters\n", stderr);
        return 1;
    }
    printf("],\"nvidia\":%s,\"driver\":%d}\n", nvidia ? "true" : "false", driver);
    return 0;
}
