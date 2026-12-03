import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { m } from "../../paraglide/messages";
import { EpochCharts } from "./EpochCharts";

test("a sparse offline history shows only its measured curves including zero loss", () => {
  const html = renderToStaticMarkup(
    <EpochCharts
      epochs={[
        { epoch: 1, train: { box: 0 }, map50: 0.2 },
        { epoch: 3, learningRate: 0.01 },
      ]}
      total={3}
      markedEpoch={1}
    />,
  );
  expect(html).toContain(m.epoch_chart_train_loss());
  expect(html).toContain(m.epoch_series_box_loss());
  expect(html).toContain(m.epoch_chart_map());
  expect(html).toContain(m.parameter_lr0());
  expect(html).not.toContain(m.epoch_chart_val_loss());
  expect(html).not.toContain(m.epoch_series_classification_loss());
  expect(html).not.toContain(m.epoch_chart_precision_recall());
  expect(html).not.toContain(m.epoch_fitness());
});
