import type { NutrientRec } from "../../src/shared/fertilizer";
import type { Language } from "../../src/shared/language";

/** Scoped to the guide, product examples and optional measurement fields. */
export const fertilizerMessages = {
  "Fertilizer guide": "Guía de fertilización",
  "K-State MF2586 guideline rates for these inputs — not a prescription; confirm with a soil test and your agronomist": "Dosis orientativas de K-State MF2586 para estos datos — no son una prescripción; confirma con un análisis de suelo y tu agrónomo",
  "Kansas-specific guide withheld outside Kansas; use your state's extension guide.": "La guía específica de Kansas no se aplica fuera de Kansas; consulta la extensión agrícola de tu estado.",
  "Expected yield is the plan's expected yield for that crop-year. Display only: rankings and cost-model nitrogen are unchanged.": "El rendimiento esperado es el del plan para ese cultivo y año. Solo informativo: no cambia las clasificaciones ni el nitrógeno del modelo de costos.",
  "Rates in lb nutrient/acre; lime in lb effective calcium carbonate (ECC)/acre, not product weight.": "Dosis en lb de nutriente/acre; cal en lb de carbonato de calcio efectivo (ECC)/acre, no peso del producto.",
  "Year": "Año", "Crop": "Cultivo", "Lime": "Cal", "Expected yield": "Rendimiento esperado",
  "Soil test needed": "Se necesita análisis de suelo",
  "Established alfalfa assumed": "Se supone que la alfalfa ya está establecida",
  "MF2586: 0 lb N/acre for established stands (p. 19). For new seedings, see the separate guidance on p. 20. Confirm establishment and nodulation with your agronomist.": "MF2586: 0 lb N/acre para alfalfa establecida (p. 19). Para siembras nuevas, consulta las recomendaciones específicas de la p. 20. Confirma el establecimiento y la nodulación con tu agrónomo.",
  "Not needed (legume) if well nodulated": "No necesario (leguminosa) si hay buena nodulación",
  "Bacteria in soybean root nodules fix nitrogen. MF2586 gives no soybean N rate. Confirm nodulation with your agronomist.": "La soja fija nitrógeno gracias a las bacterias de los nódulos de sus raíces. MF2586 no indica una dosis de N para la soja. Confirma la nodulación con tu agrónomo.",
  "Confirm with agronomist": "Confirma con tu agrónomo",
  "Crop removal": "Extracción por cosecha",
  "Removal is not an application rate.": "La extracción no es una dosis de aplicación.",
  "sufficiency": "suficiencia", "build-maintenance": "incremento y mantenimiento", "removal": "extracción", "formula": "fórmula", "not-needed": "no necesario", "soil-test-needed": "se necesita análisis de suelo",
  "Source details and assumptions (original English)": "Detalles de la fuente y supuestos (original en inglés)",
  "Fertilizer inputs (optional)": "Datos de fertilización (opcionales)",
  "Leave lab values blank if not tested. P/K will show soil test needed and crop removal, not a guessed rate.": "Deja vacíos los valores no analizados. P/K indicará que se necesita un análisis y mostrará la extracción, sin inventar una dosis.",
  "Profile nitrate-N (lb/acre, 0–24 in)": "Nitrato-N del perfil (lb/acre, 0–24 pulg)",
  "Mehlich-3 P (ppm)": "P Mehlich-3 (ppm)", "Extractable K (ppm)": "K extraíble (ppm)",
  "Sikora buffer pH (5.7–7.1)": "pH tampón Sikora (5.7–7.1)",
  "Profile sulfate-S (ppm S, 0–24 in)": "Sulfato-S del perfil (ppm S, 0–24 pulg)",
  "DTPA zinc (ppm)": "Zinc DTPA (ppm)", "Plant-available manure N (lb/acre)": "N disponible del estiércol (lb/acre)",
  "N application method": "Método de aplicación de N", "Broadcast / fall preplant (default)": "Al voleo / otoño antes de sembrar (predeterminado)", "Injected or split": "Inyectado o fraccionado",
  "P/K program": "Programa P/K", "Sufficiency (default)": "Suficiencia (predeterminado)", "Build-maintenance (4 years)": "Incremento y mantenimiento (4 años)",
  "Source": "Fuente", "Inputs used": "Datos utilizados",
  "Initial lab values are reused each year; retest before application. No future soil tests are simulated.": "Los valores iniciales del laboratorio se reutilizan cada año; repite el análisis antes de aplicar. No se simulan análisis futuros.",
  "Mapped organic matter (USDA SSURGO)": "Materia orgánica cartografiada (USDA SSURGO)",
  "Farmer soil-test organic matter": "Materia orgánica del análisis del agricultor",
  "Lime assumes 6-inch incorporation (2 inches for established alfalfa); no-till needs one-third of the 6-inch rate. Confirm depth before use.": "La cal supone incorporación a 6 pulg (2 para alfalfa establecida); sin labranza se necesita un tercio de la dosis de 6 pulg. Confirma la profundidad antes de usarla.",
  "Products & timing": "Productos y aplicación",
  "How was this calculated?": "¿Cómo se calculó?",
  "Illustrative alternatives, not ranked. No price comparison. Check the purchased product's guaranteed analysis. Amounts are pounds of product, not pounds of nutrient; liquid products are not gallons.": "Alternativas ilustrativas, sin clasificar ni comparar precios. Verifica el análisis garantizado del producto comprado. Son libras de producto, no de nutriente; los líquidos no se expresan en galones.",
  "Option": "Opción", "lb product/acre": "lb de producto/acre", "N credit from phosphate and sulfate": "Crédito de N del fosfato y sulfato", "Excess N": "N excedente",
  "These products supply more N than the guideline; discuss a different P/S source with your agronomist.": "Estos productos aportan más N que la guía; consulta otra fuente de P/S con tu agrónomo.",
  "No product rate for removal-only estimates or missing soil tests.": "No se calculan dosis de producto a partir de estimaciones de extracción o sin análisis de suelo.",
  "Ag lime": "Cal agrícola", "No lime application indicated by these inputs.": "Estos datos no indican necesidad de aplicar cal.", "Source notes and inputs (original English)": "Notas y datos de la fuente (inglés original)", "Product ECC (%) from supplier label": "ECC del producto (%) según la etiqueta del proveedor",
  "Enter a valid ECC greater than 0 and at most 100%.": "Ingresa un ECC mayor que 0 y de hasta 100%.",
  "Soil test and product ECC needed before calculating aglime pounds.": "Se necesitan el análisis de suelo y el ECC del producto para calcular las libras de cal agrícola.",
  "Product lb/acre = nutrient lb/acre ÷ (analysis % / 100).": "lb de producto/acre = lb de nutriente/acre ÷ (análisis % / 100).",
  "Size MAP/DAP to P2O5; credit its N and ammonium-sulfate N, then remaining N = max(0, guideline N − credits). Potash = K2O ÷ 0.60. Aglime = lb ECC ÷ (product ECC % / 100).": "Calcula MAP/DAP según P2O5; descuenta su N y el del sulfato de amonio: N restante = máx(0, N de la guía − créditos). Potasa = K2O ÷ 0.60. Cal agrícola = lb de ECC ÷ (ECC del producto % / 100).",
  "Expected yield is the plan's expected yield for this crop-year.": "El rendimiento esperado es el del plan para este cultivo y año.",
  "Inputs": "Datos utilizados", "Known product analyses": "Análisis de los productos",
  "Anhydrous ammonia": "Amoníaco anhidro", "Urea": "Urea", "Ammonium sulfate": "Sulfato de amonio", "Potash (potassium chloride)": "Potasa (cloruro de potasio)",
  "Removal only — not an application rate": "Solo extracción — no es una dosis de aplicación",
  "Timing & placement": "Momento y colocación",
} as const;
// Timing notes already carry Spanish in the engine; match only complete English notes for Korean.
const fertilizerKo: Partial<Record<string, string>> = {
  "Fertilizer guide": "비료 사용 안내",
  "K-State MF2586 guideline rates for these inputs — not a prescription; confirm with a soil test and your agronomist": "입력값을 바탕으로 K-State MF2586 지침에 따라 계산한 참고용 시비량이며, 처방이 아닙니다. 토양 검사를 받고 농업 전문가와 확인하세요.",
  "Kansas-specific guide withheld outside Kansas; use your state's extension guide.": "캔자스주 밖에서는 캔자스주 전용 시비량을 표시하지 않습니다. 해당 주의 농업 보급 기관 지침을 참고하세요.",
  "Expected yield is the plan's expected yield for that crop-year. Display only: rankings and cost-model nitrogen are unchanged.": "예상 수확량은 윤작 계획에서 해당 연도와 작물에 대해 예상한 값입니다. 이 안내는 참고용이며 순위나 비용 모델의 질소량은 바뀌지 않습니다.",
  "Rates in lb nutrient/acre; lime in lb effective calcium carbonate (ECC)/acre, not product weight.": "시비량은 양분 무게(lb/acre)입니다. 석회는 제품 무게가 아닌 유효 탄산칼슘(ECC) 무게(lb ECC/acre)로 표시합니다.",
  "Year": "연도", "Crop": "작물", "Lime": "석회", "Expected yield": "예상 수확량",
  "Soil test needed": "토양 검사 필요",
  "Established alfalfa assumed": "이미 정착한 알팔파로 가정",
  "MF2586: 0 lb N/acre for established stands (p. 19). For new seedings, see the separate guidance on p. 20. Confirm establishment and nodulation with your agronomist.": "MF2586: 이미 정착한 알팔파의 질소 시비량은 0 lb N/acre입니다(19쪽). 새로 파종할 때는 20쪽의 별도 지침을 따르세요. 농업 전문가와 정착 및 뿌리혹 형성 여부를 확인하세요.",
  "Not needed (legume) if well nodulated": "뿌리혹이 잘 형성되면 필요 없음(두과작물)",
  "Bacteria in soybean root nodules fix nitrogen. MF2586 gives no soybean N rate. Confirm nodulation with your agronomist.": "대두의 뿌리혹 속 세균이 질소를 고정합니다. MF2586에는 대두 질소 시비량이 없습니다. 농업 전문가와 뿌리혹 형성 여부를 확인하세요.",
  "Confirm with agronomist": "농업 전문가와 확인하세요",
  "Crop removal": "수확으로 반출되는 양",
  "Removal is not an application rate.": "반출량은 시비량이 아닙니다.",
  "sufficiency": "필요량 충족", "build-maintenance": "토양 양분 축적·유지", "removal": "수확에 따른 반출", "formula": "계산식", "not-needed": "필요 없음", "soil-test-needed": "토양 검사 필요",
  "Source details and assumptions (original English)": "출처와 가정 (영어 원문)",
  "Fertilizer inputs (optional)": "비료 관련 입력값 (선택 사항)",
  "Leave lab values blank if not tested. P/K will show soil test needed and crop removal, not a guessed rate.": "검사하지 않은 항목은 비워 두세요. P/K는 시비량을 임의로 추정하지 않고 토양 검사가 필요하다는 안내와 수확으로 반출되는 양을 표시합니다.",
  "Profile nitrate-N (lb/acre, 0–24 in)": "토양 단면의 질산태 질소 (lb/acre, 0–24 in)",
  "Mehlich-3 P (ppm)": "Mehlich-3 추출 인(P) (ppm)", "Extractable K (ppm)": "추출성 칼륨(K) (ppm)",
  "Sikora buffer pH (5.7–7.1)": "Sikora 완충 pH (5.7–7.1)",
  "Profile sulfate-S (ppm S, 0–24 in)": "토양 단면의 황산염태 황 (ppm S, 0–24 in)",
  "DTPA zinc (ppm)": "DTPA 추출 아연 (ppm)", "Plant-available manure N (lb/acre)": "가축 분뇨 중 작물이 이용할 수 있는 질소 (lb/acre)",
  "N application method": "질소 시비 방법", "Broadcast / fall preplant (default)": "가을 파종 전 전면 살포 (기본값)", "Injected or split": "주입 또는 분할 시비",
  "P/K program": "인·칼륨(P/K) 시비 방식", "Sufficiency (default)": "필요량 충족 (기본값)", "Build-maintenance (4 years)": "토양 양분 축적·유지 (4년)",
  "Source": "출처", "Inputs used": "사용한 입력값",
  "Initial lab values are reused each year; retest before application. No future soil tests are simulated.": "매년 같은 초기 검사값을 사용합니다. 비료를 주기 전에 토양을 다시 검사하세요. 향후 토양 검사 결과를 모의 계산하지 않습니다.",
  "Mapped organic matter (USDA SSURGO)": "토양 지도에서 추정한 유기물 함량 (USDA SSURGO)",
  "Farmer soil-test organic matter": "농가의 토양 검사로 측정한 유기물 함량",
  "Lime assumes 6-inch incorporation (2 inches for established alfalfa); no-till needs one-third of the 6-inch rate. Confirm depth before use.": "석회는 토양에 6인치 깊이까지 섞는 것으로 가정합니다(이미 정착한 알팔파는 2인치). 무경운 재배에는 6인치 기준량의 1/3이 필요합니다. 사용 전에 깊이를 확인하세요.",
  "Products & timing": "비료 제품과 시비 시기",
  "How was this calculated?": "어떻게 계산했나요?",
  "Illustrative alternatives, not ranked. No price comparison. Check the purchased product's guaranteed analysis. Amounts are pounds of product, not pounds of nutrient; liquid products are not gallons.": "예시일 뿐이며 순위를 매기거나 가격을 비교하지 않습니다. 구입한 제품 라벨의 보증 성분 함량을 확인하세요. 표시된 양은 양분이 아닌 제품의 무게(lb)입니다. 액상 제품도 단위는 파운드(lb)이며 갤런이 아닙니다.",
  "Option": "선택지", "lb product/acre": "lb 제품/acre", "N credit from phosphate and sulfate": "인산염과 황산염 비료에서 공급되어 차감하는 질소량", "Excess N": "초과 질소량",
  "These products supply more N than the guideline; discuss a different P/S source with your agronomist.": "이 제품들의 질소 공급량이 지침의 기준량을 초과합니다. 다른 인·황(P/S) 공급원에 대해 농업 전문가와 상의하세요.",
  "No product rate for removal-only estimates or missing soil tests.": "수확에 따른 양분 반출량 추정치만 있거나 토양 검사 결과가 없으면 제품 시비량을 계산하지 않습니다.",
  "Ag lime": "농업용 석회", "No lime application indicated by these inputs.": "입력값에 따르면 석회 시용이 필요하지 않습니다.",
  "Source notes and inputs (original English)": "출처의 주석과 입력값 (영어 원문)", "Product ECC (%) from supplier label": "공급업체 라벨에 표시된 제품 ECC (%)",
  "Enter a valid ECC greater than 0 and at most 100%.": "ECC는 0보다 크고 100% 이하인 값을 입력하세요.",
  "Soil test and product ECC needed before calculating aglime pounds.": "농업용 석회 제품의 무게(lb)를 계산하려면 토양 검사 결과와 제품 ECC가 필요합니다.",
  "Product lb/acre = nutrient lb/acre ÷ (analysis % / 100).": "제품량(lb/acre) = 양분량(lb/acre) ÷ (보증 성분 함량 % / 100).",
  "Size MAP/DAP to P2O5; credit its N and ammonium-sulfate N, then remaining N = max(0, guideline N − credits). Potash = K2O ÷ 0.60. Aglime = lb ECC ÷ (product ECC % / 100).": "P2O5 기준량에 맞춰 MAP/DAP 양을 계산합니다. MAP/DAP와 황산암모늄이 공급하는 질소량을 차감합니다. 남은 질소량 = max(0, 지침의 질소량 − 차감량). 염화칼륨 = K2O ÷ 0.60. 농업용 석회 = lb ECC ÷ (제품 ECC % / 100).",
  "Expected yield is the plan's expected yield for this crop-year.": "예상 수확량은 윤작 계획에서 해당 연도와 작물에 대해 예상한 값입니다.",
  "Inputs": "입력값", "Known product analyses": "제품별 보증 성분 함량",
  "Anhydrous ammonia": "무수 암모니아", "Urea": "요소", "Ammonium sulfate": "황산암모늄", "Potash (potassium chloride)": "칼륨 비료(염화칼륨)",
  "Removal only — not an application rate": "수확에 따른 반출량일 뿐 시비량이 아닙니다",
  "Timing & placement": "시비 시기와 위치",
  "MF2586 uses fertilizer recovery efficiency 0.65 for injected or split N versus 0.55 for broadcast, fall-applied pre-plant N. Product choice alone does not change this input.": "MF2586은 질소 비료를 주입하거나 나누어 줄 때는 회수 효율 0.65를, 가을에 파종 전 전면 살포할 때는 0.55를 적용합니다. 제품만 바꿔도 이 입력값이 달라지는 것은 아닙니다.",
  "These are total broadcast-plus-banded nutrient amounts, not in-furrow rates. Keep seed-contact N + K2O within crop- and equipment-specific safety guidance; these product amounts are not a seed-safety approval.": "전면 살포량과 띠 모양으로 시비하는 양을 합한 총 양분량이며, 파종 골에 넣는 시비량이 아닙니다. 종자에 닿는 N + K2O 양은 작물과 장비별 안전 기준을 지켜야 합니다. 표시된 제품량이 종자에 안전하다는 뜻은 아닙니다.",
};

export function fertilizerText(key: string, language: string): string {
  const catalog: Partial<Record<string, string>> | undefined = language === "ko" ? fertilizerKo : language === "es" ? fertilizerMessages : undefined;
  return catalog && Object.hasOwn(catalog, key) ? catalog[key] ?? key : key;
}

/** The engine shares a basis code for an assumed zero and a missing equation. */
export function legumeNitrogen(crop: string, rec: NutrientRec, language: Language) {
  if (rec.basis !== "legume-not-needed") return null;
  if (rec.nutrient === "N" && crop === "alfalfa" && rec.lbPerAcre === 0) return {
    status: fertilizerText("Established alfalfa assumed", language),
    note: fertilizerText("MF2586: 0 lb N/acre for established stands (p. 19). For new seedings, see the separate guidance on p. 20. Confirm establishment and nodulation with your agronomist.", language),
  };
  if (rec.nutrient === "N" && crop === "soybean" && rec.lbPerAcre === null) return {
    status: fertilizerText("Not needed (legume) if well nodulated", language),
    note: fertilizerText("Bacteria in soybean root nodules fix nitrogen. MF2586 gives no soybean N rate. Confirm nodulation with your agronomist.", language),
  };
  return { status: fertilizerText("Confirm with agronomist", language), note: null };
}
