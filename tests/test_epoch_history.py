import json

import pytest

from seedctl.training.history import read_epochs


def test_ultralytics_csv_retains_zeroes_and_missing_values_and_normalizes_headings(
    tmp_path,
):
    source = tmp_path / "results.csv"
    source.write_text(
        " epoch, train/dfl_loss, val/l1_loss,metrics/mAP50-95(B),lr/pg0,time\n 1, 0,0.8,,0.001,12\n2,0.5,,0.3,,24\n"
    )
    assert read_epochs(source) == [
        {
            "epoch": 1,
            "train": {"regression": 0},
            "val": {"regression": 0.8},
            "learningRate": 0.001,
        },
        {"epoch": 2, "train": {"regression": 0.5}, "map50To95": 0.3},
    ]


@pytest.mark.parametrize(
    "data",
    [
        "epoch,time\n1,10",
        "epoch,metrics/recall(B)\n1,nan",
        "epoch,val/dfl_loss,val/l1_loss\n1,0.2,0.3",
    ],
)
def test_csv_rejects_unmeasured_invalid_or_ambiguous_epochs(tmp_path, data):
    source = tmp_path / "results.csv"
    source.write_text(data)
    with pytest.raises(ValueError, match="results.csv:2"):
        read_epochs(source)


@pytest.mark.parametrize(
    "observation",
    [
        {"outcome": "success"},
        {},
        {"train": {}},
        {"val": {}},
        {"recordedAt": "2026-08-28T00:00:00.000Z"},
    ],
)
def test_journal_requires_a_measured_metric(tmp_path, observation):
    source = tmp_path / "epochs.jsonl"
    source.write_text(json.dumps({"epoch": 1, **observation}))
    with pytest.raises(ValueError, match="epochs.jsonl:1"):
        read_epochs(source)
