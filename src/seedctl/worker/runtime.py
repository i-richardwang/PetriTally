from seedctl.contracts.protocol import HOST_PROTOCOL


def runtime_description() -> dict[str, int]:
    """Verify Ultralytics imports without loading weights or network access and report the host protocol."""
    from seedctl.detectors.ultralytics.runtime import load_training_trainer, load_yolo

    load_yolo()
    load_training_trainer()
    return {"hostProtocol": HOST_PROTOCOL}
