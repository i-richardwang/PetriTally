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
typedef int (WINAPI *CudaCapability)(int *, int *, int);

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

int main(void) {
    int nvidia = has_nvidia(), driver = 0, capability = 0;
    HMODULE dll = LoadLibraryExW(L"nvcuda.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (dll) {
        CudaInit init = (CudaInit)(void *)GetProcAddress(dll, "cuInit");
        CudaQuery version = (CudaQuery)(void *)GetProcAddress(dll, "cuDriverGetVersion");
        CudaQuery count = (CudaQuery)(void *)GetProcAddress(dll, "cuDeviceGetCount");
        CudaGet get = (CudaGet)(void *)GetProcAddress(dll, "cuDeviceGet");
        CudaCapability caps = (CudaCapability)(void *)GetProcAddress(dll, "cuDeviceComputeCapability");
        int devices = 0;
        if (init && version && count && get && caps && init(0) == 0 &&
            version(&driver) == 0 && count(&devices) == 0) {
            for (int i = 0; i < devices; i++) {
                int device, major, minor;
                nvidia = 1;
                if (get(&device, i) == 0 && caps(&major, &minor, device) == 0 &&
                    major * 10 + minor > capability) capability = major * 10 + minor;
            }
        }
        FreeLibrary(dll);
    }
    if (nvidia < 0) return 1;
    printf("{\"nvidia\":%s,\"driver\":%d,\"capability\":%d}\n",
           nvidia ? "true" : "false", driver, capability);
    return 0;
}
