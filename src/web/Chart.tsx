import { BarChart, LineChart, type BarSeriesOption, type LineSeriesOption } from "echarts/charts";
import { AxisPointerComponent, GridComponent, type GridComponentOption } from "echarts/components";
import * as echarts from "echarts/core";
import type { ComposeOption, ECharts, LinearGradientObject } from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { useLayoutEffect, useRef, useState } from "react";
import { formatDate, num } from "./common.ts";

echarts.use([LineChart, BarChart, GridComponent, AxisPointerComponent, SVGRenderer]);

type Option = ComposeOption<LineSeriesOption | BarSeriesOption | GridComponentOption>;
interface Series {
  label: string;
  color: string;
  values: number[];
}
interface ChartProps {
  dates: string[];
  series: Series[];
  bars?: boolean;
}
interface SparkProps {
  spark: number[];
  color: string;
}

function fill(color: string, opacity: number) {
  const gradient: LinearGradientObject = {
    type: "linear",
    x: 0,
    y: 0,
    x2: 0,
    y2: 1,
    colorStops: [
      { offset: 0, color },
      { offset: 1, color: `color-mix(in srgb, ${color} 0%, transparent)` },
    ],
  };
  return { color: gradient, opacity, origin: "start" as const };
}

function sparkOption({ spark, color }: SparkProps): Option {
  return {
    animation: false,
    grid: { left: 0, right: 0, top: 4, bottom: 2 },
    xAxis: { type: "category", show: false, boundaryGap: false },
    yAxis: { type: "value", show: false, scale: true, min: "dataMin", max: "dataMax" },
    series: [
      {
        type: "line",
        data: spark,
        silent: true,
        showSymbol: false,
        smooth: 0.25,
        lineStyle: { color, width: 1.8 },
        areaStyle: fill(color, 0.21),
      },
    ],
  };
}

function chartOption({ dates, series, bars }: ChartProps): Option {
  const axisLabel = { color: "var(--color-muted)", margin: 12, hideOverlap: true };
  return {
    animation: false,
    textStyle: { fontFamily: "system-ui, sans-serif" },
    grid: { top: 12, left: 2, right: 5, bottom: 3, outerBoundsMode: "same" },
    xAxis: {
      type: "category",
      data: dates,
      boundaryGap: !!bars,
      axisLine: { onZero: false, lineStyle: { color: "var(--color-grid)" } },
      axisTick: { show: false },
      axisLabel: {
        ...axisLabel,
        formatter: (date: string) => `   ${formatDate(date)}   `,
        showMinLabel: true,
        showMaxLabel: true,
      },
      axisPointer: {
        show: true,
        snap: true,
        label: { show: false },
        type: bars ? "shadow" : "line",
        lineStyle: { color: "var(--color-muted)", type: "dashed" },
        shadowStyle: { color: "var(--color-hover)" },
      },
    },
    yAxis: {
      type: "value",
      scale: !bars,
      minInterval: 1,
      splitNumber: 5,
      axisLabel: { ...axisLabel, formatter: num },
      splitLine: { lineStyle: { type: "dashed", color: "var(--color-grid)" } },
    },
    series: series.map(({ label, values, color }): LineSeriesOption | BarSeriesOption => {
      const shared = { name: label, data: values, color };
      if (bars)
        return {
          ...shared,
          type: "bar",
          barMaxWidth: 18,
          barGap: "10%",
          itemStyle: { borderRadius: [2, 2, 0, 0] },
          emphasis: { itemStyle: { color } },
        };
      const lineStyle = { color, width: 2.5 };
      const areaStyle = fill(color, 0.15);
      return {
        ...shared,
        type: "line",
        smooth: 0.25,
        smoothMonotone: "x",
        lineStyle,
        areaStyle,
        symbol: "circle",
        showSymbol: false,
        symbolSize: 7,
        emphasis: {
          lineStyle,
          areaStyle,
          scale: false,
          itemStyle: { color, borderColor: "var(--color-panel)", borderWidth: 1 },
        },
      };
    }),
  };
}

export default function Chart(props: ChartProps | SparkProps) {
  if ("spark" in props) return <Plot option={sparkOption(props)} />;
  return <Plot option={chartOption(props)} details={props} />;
}

function Plot({ option, details }: { option: Option; details?: ChartProps }) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<ECharts | null>(null);
  const [index, setIndex] = useState<number | null>(null);

  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    const chart = echarts.init(node, undefined, {
      renderer: "svg",
      width: node.clientWidth || 1,
      height: node.clientHeight || 1,
    });
    instance.current = chart;
    chart.on("updateAxisPointer", (event) => {
      const { axesInfo } = event as { axesInfo: { value: number }[] };
      setIndex(axesInfo[0]?.value ?? null);
    });
    const resize = new ResizeObserver(() => {
      const width = node.clientWidth,
        height = node.clientHeight;
      if (width && height && (chart.getWidth() !== width || chart.getHeight() !== height)) {
        chart.resize({ width, height });
      }
    });
    resize.observe(node);
    return () => {
      resize.disconnect();
      chart.dispose();
      instance.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    instance.current?.setOption(option, { notMerge: true });
  }, [option]);

  if (!details)
    return (
      <div
        ref={host}
        className="pointer-events-none h-7 w-2/5 min-w-0 sm:h-10 sm:w-1/2"
        aria-hidden="true"
      />
    );
  const { dates, series } = details;
  const last = dates.length - 1;
  const current = Math.min(index ?? last, last);
  const value = (s: Series) => num(s.values[current]);
  const date = formatDate(dates[current], true);
  function moveTo(index: number) {
    const chart = instance.current;
    if (!chart) return;
    const x = chart.convertToPixel({ xAxisIndex: 0 }, index);
    chart.dispatchAction({ type: "updateAxisPointer", x, y: chart.getHeight() / 2 });
  }

  function hide() {
    instance.current?.dispatchAction({ type: "updateAxisPointer", currTrigger: "leave" });
  }

  return (
    <div className={details.bars ? "chart" : "chart chart-backlog"}>
      <input
        className="pointer-events-none absolute inset-0 size-full opacity-0"
        type="range"
        min={0}
        max={last}
        value={current}
        aria-label={series.map((s) => s.label).join(", ")}
        aria-valuetext={[date, ...series.map((s) => `${s.label} ${value(s)}`)].join(", ")}
        onFocus={() => moveTo(current)}
        onBlur={hide}
        onChange={(event) => moveTo(event.currentTarget.valueAsNumber)}
        onKeyDown={(event) => {
          if (event.key === "Escape") hide();
        }}
      />
      <div className="h-full" ref={host} aria-hidden="true" />
      {index !== null && (
        <div
          role="tooltip"
          className={`pointer-events-none absolute top-0.5 z-2 w-50 rounded-lg border border-line bg-panel px-4 py-3 text-xs leading-normal shadow-floating ${current > last / 2 ? "left-1.5" : "right-1.5"}`}
        >
          <b>{date}</b>
          {series.map((s) => (
            <div key={s.label} className="mt-1.5 flex items-center gap-2 text-muted">
              <i className="size-2 rounded-full" style={{ background: s.color }} />
              {s.label}
              <strong className="ml-auto text-ink">{value(s)}</strong>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
