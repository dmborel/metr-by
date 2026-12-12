import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
} from "@ui-sdk/react/drawer";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import {
  REPAIR_OPTIONS,
  WALL_OPTIONS,
  type FilterState,
  type PropertyTypeFilter,
  type SourceFilter,
} from "../state/filters.js";

interface FiltersSheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly filters: FilterState;
  readonly districts: readonly string[];
  readonly matchCount: number;
  readonly onChange: (next: FilterState) => void;
  readonly onReset: () => void;
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function FiltersSheet({
  open,
  onOpenChange,
  filters,
  districts,
  matchCount,
  onChange,
  onReset,
}: FiltersSheetProps) {
  const allWallsSelected = WALL_OPTIONS.every((w) => filters.houseTypes.includes(w.value));
  const allRepairsSelected = REPAIR_OPTIONS.every((r) => filters.repairs.includes(r.value));

  return (
    <Drawer driver="pointer" open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DrawerBackdrop />
      <DrawerContent>
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-header">
          <DrawerTitle className="sheet-title">Фильтры</DrawerTitle>
          <DrawerClose className="icon-close-btn" aria-label="Закрыть фильтры">
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </DrawerClose>
        </div>

        <div className="sheet-body">
          <div className="field-group">
            <span className="field-label">Тип недвижимости</span>
            <ToggleGroup
              aria-label="Тип недвижимости"
              value={[filters.propertyType]}
              onValueChange={(vals) => {
                const next = vals[0] as PropertyTypeFilter | undefined;
                if (next) onChange({ ...filters, propertyType: next });
              }}
            >
              <Toggle value="flats">Квартиры</Toggle>
              <Toggle value="business_apartments">Бизнес-апартаменты</Toggle>
              <Toggle value="all">Все</Toggle>
            </ToggleGroup>
          </div>

          <div className="field-group">
            <span className="field-label">Площадка</span>
            <ToggleGroup
              aria-label="Площадка"
              value={[filters.source]}
              onValueChange={(vals) => {
                const next = vals[0] as SourceFilter | undefined;
                if (next) onChange({ ...filters, source: next });
              }}
            >
              <Toggle value="all">Все</Toggle>
              <Toggle value="kufar">Kufar</Toggle>
              <Toggle value="realt">Realt.by</Toggle>
            </ToggleGroup>
          </div>

          <div className="field-group full-select">
            <Select
              value={filters.district}
              onValueChange={(val) => {
                if (val) onChange({ ...filters, district: val });
              }}
            >
              <SelectLabel className="field-label">Район Минска</SelectLabel>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Все районы</SelectItem>
                {districts.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="field-group">
            <span className="field-label">Цена, USD</span>
            <div className="grid-2">
              <input
                aria-label="Цена от, USD"
                type="number"
                inputMode="numeric"
                step="5000"
                placeholder="от"
                className="num-input num"
                value={filters.minPrice ?? ""}
                onChange={(e) =>
                  onChange({ ...filters, minPrice: parseOptionalNumber(e.target.value) })
                }
              />
              <input
                aria-label="Цена до, USD"
                type="number"
                inputMode="numeric"
                step="5000"
                placeholder="до"
                className="num-input num"
                value={filters.maxPrice ?? ""}
                onChange={(e) =>
                  onChange({ ...filters, maxPrice: parseOptionalNumber(e.target.value) })
                }
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="field-group">
              <span className="field-label">Площадь, м²</span>
              <div className="grid-2">
                <input
                  aria-label="Площадь от, м²"
                  type="number"
                  inputMode="numeric"
                  placeholder="от"
                  className="num-input num"
                  value={filters.minArea ?? ""}
                  onChange={(e) =>
                    onChange({ ...filters, minArea: parseOptionalNumber(e.target.value) })
                  }
                />
                <input
                  aria-label="Площадь до, м²"
                  type="number"
                  inputMode="numeric"
                  placeholder="до"
                  className="num-input num"
                  value={filters.maxArea ?? ""}
                  onChange={(e) =>
                    onChange({ ...filters, maxArea: parseOptionalNumber(e.target.value) })
                  }
                />
              </div>
            </div>

            <div className="field-group">
              <label htmlFor="minYearInput" className="field-label">
                Год от
              </label>
              <input
                id="minYearInput"
                type="number"
                inputMode="numeric"
                placeholder="например 2010"
                className="num-input num"
                value={filters.minYear ?? ""}
                onChange={(e) =>
                  onChange({ ...filters, minYear: parseOptionalNumber(e.target.value) })
                }
              />
            </div>
          </div>

          <div className="grid-2 full-select">
            <div className="field-group">
              <Select
                value={String(filters.maxMetro)}
                onValueChange={(val) => {
                  if (val) onChange({ ...filters, maxMetro: Number(val) });
                }}
              >
                <SelectLabel className="field-label">До метро</SelectLabel>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="99">Любое</SelectItem>
                  <SelectItem value="5">до 5 мин</SelectItem>
                  <SelectItem value="10">до 10 мин</SelectItem>
                  <SelectItem value="15">до 15 мин</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="field-group">
              <Select
                value={String(filters.minDiscount)}
                onValueChange={(val) => {
                  if (val) onChange({ ...filters, minDiscount: Number(val) });
                }}
              >
                <SelectLabel className="field-label">Скидка к рынку</SelectLabel>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Любая</SelectItem>
                  <SelectItem value="5">от 5%</SelectItem>
                  <SelectItem value="10">от 10%</SelectItem>
                  <SelectItem value="12">от 12%</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="field-group">
            <div className="field-label-row">
              <span className="field-label">Стены</span>
              <button
                type="button"
                className="field-action-btn"
                aria-label={
                  allWallsSelected ? "Сбросить выбор стен" : "Выбрать все материалы стен"
                }
                onClick={() =>
                  onChange({
                    ...filters,
                    houseTypes: allWallsSelected ? [] : WALL_OPTIONS.map((w) => w.value),
                  })
                }
              >
                {allWallsSelected ? "Сбросить" : "Выбрать все"}
              </button>
            </div>
            <ToggleGroup
              multiple
              aria-label="Материал стен"
              value={[...filters.houseTypes]}
              onValueChange={(vals) => onChange({ ...filters, houseTypes: vals })}
            >
              {WALL_OPTIONS.map((w) => (
                <Toggle key={w.value} value={w.value}>
                  {w.label}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>

          <div className="field-group">
            <div className="field-label-row">
              <span className="field-label">Ремонт</span>
              <button
                type="button"
                className="field-action-btn"
                aria-label={
                  allRepairsSelected ? "Сбросить выбор ремонта" : "Выбрать все варианты ремонта"
                }
                onClick={() =>
                  onChange({
                    ...filters,
                    repairs: allRepairsSelected ? [] : REPAIR_OPTIONS.map((r) => r.value),
                  })
                }
              >
                {allRepairsSelected ? "Сбросить" : "Выбрать все"}
              </button>
            </div>
            <ToggleGroup
              multiple
              aria-label="Состояние и ремонт"
              value={[...filters.repairs]}
              onValueChange={(vals) => onChange({ ...filters, repairs: vals })}
            >
              {REPAIR_OPTIONS.map((r) => (
                <Toggle key={r.value} value={r.value}>
                  {r.label}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>

          <div className="switch-list">
            <label className="switch-row">
              <span>Только со снижением цены</span>
              <Switch
                checked={filters.onlyDrops}
                onCheckedChange={(checked) => onChange({ ...filters, onlyDrops: checked })}
              >
                <SwitchThumb />
              </Switch>
            </label>

            <label className="switch-row">
              <span>Не первый этаж</span>
              <Switch
                checked={filters.notFirst}
                onCheckedChange={(checked) => onChange({ ...filters, notFirst: checked })}
              >
                <SwitchThumb />
              </Switch>
            </label>

            <label className="switch-row">
              <span>Не последний этаж</span>
              <Switch
                checked={filters.notLast}
                onCheckedChange={(checked) => onChange({ ...filters, notLast: checked })}
              >
                <SwitchThumb />
              </Switch>
            </label>
          </div>
        </div>

        <div className="sheet-footer">
          <button type="button" className="btn-secondary" onClick={onReset}>
            Сбросить
          </button>
          <DrawerClose className="btn-primary">
            Показать ({matchCount.toLocaleString("ru-RU")})
          </DrawerClose>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
