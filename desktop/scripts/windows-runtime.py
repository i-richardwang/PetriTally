"""Exercise CUDA and apply the selected device to an enrolled Worker profile."""

import json
import sys
from contextlib import redirect_stdout
from dataclasses import replace


def verify_cuda() -> dict[str, str]:
    import torch

    errors = []
    for index in range(torch.cuda.device_count()):
        device = f"cuda:{index}"
        try:
            with torch.enable_grad():
                x = torch.ones((8, 8), device=device, requires_grad=True)
                (x @ x).sum().backward()
                torch.cuda.synchronize(index)
            return {"id": device, "name": torch.cuda.get_device_name(index)}
        except RuntimeError as error:
            errors.append(f"{device}: {error}")
    return {"error": "; ".join(errors) or "PyTorch could not use any CUDA device"}


def bind_device(name: str, device: str) -> None:
    from seedctl.worker.host.profiles import load_profile, save_profile

    profile = load_profile(name)
    if profile.device != device:
        save_profile(name, replace(profile, device=device))


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["verify-cuda"]:
            with redirect_stdout(sys.stderr):
                result = verify_cuda()
            print(json.dumps(result))
        case ["bind", name, device]:
            bind_device(name, device)
        case _:
            sys.exit("Expected verify-cuda or bind PROFILE DEVICE")
