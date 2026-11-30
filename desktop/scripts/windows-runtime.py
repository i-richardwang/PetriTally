"""Verify the chosen runtime and bind this desktop's enrolled profile to it."""

import json
import sys
from dataclasses import replace


def training_device(backend):
    import torch

    if backend == "cpu":
        return {"device": "cpu", "name": "CPU"}
    errors = []
    for index in range(torch.cuda.device_count()):
        device = f"cuda:{index}"
        try:
            # A driver can enumerate a GPU even when the wheel has no kernels
            # for it. Exercise forward and backward before admitting training.
            with torch.enable_grad():
                x = torch.ones((8, 8), device=device, requires_grad=True)
                (x @ x).sum().backward()
                torch.cuda.synchronize(index)
            return {"device": device, "name": torch.cuda.get_device_name(index)}
        except RuntimeError as error:
            errors.append(str(error))
    raise RuntimeError("; ".join(errors) or "PyTorch could not use the NVIDIA driver")


if __name__ == "__main__":
    action, value = sys.argv[1:3]
    if action == "verify":
        print(json.dumps(training_device(value)))
    elif action == "bind":
        from seedctl.worker.host.profiles import load_profile, save_profile

        profile = load_profile(value)
        device = sys.argv[3]
        if profile.device != device:
            save_profile(value, replace(profile, device=device))
    else:
        raise ValueError(action)
