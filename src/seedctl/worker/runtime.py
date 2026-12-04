HOST_PROTOCOL = 1


def runtime_description() -> dict[str, int]:
    """Verify Ultralytics imports without loading weights or network access and report host protocol 1."""
    from seedctl.detectors.ultralytics.runtime import load_training_trainer, load_yolo

    load_yolo()
    load_training_trainer()
    return {"hostProtocol": HOST_PROTOCOL}
