// D5 预置精选成品参考图库（轻量 SVG，随服务镜像分发，不使用任何外部公网图链）。
// 图文件由 scripts/generate-curated-assets.ts 依据本表确定性生成到 backend/assets/curated/。

export type CuratedKind = 'bowl' | 'pile' | 'slices' | 'round' | 'fruit' | 'stack' | 'cup';

export interface CuratedCategory {
  file: string;
  label: string;
  kind: CuratedKind;
  palette: [string, string, string];
  keywords: string[];
}

export const CURATED_URL_PREFIX = '/api/v1/assets/curated/';

export const CURATED_CATEGORIES: CuratedCategory[] = [
  { file: 'bun.svg', label: '馒头包子', kind: 'round', palette: ['#FFF3D6', '#F3D9A4', '#6B4F2A'], keywords: ['馒头', '花卷', '包子', '面包', '吐司', '芝麻馒头', '小馒头', '发糕', '米糕', '蒸糕'] },
  { file: 'wonton.svg', label: '馄饨饺子', kind: 'bowl', palette: ['#FFF7E8', '#F2D7B0', '#D9A066'], keywords: ['馄饨', '饺子', '水饺', '云吞', '小馄饨', '煎饺', '锅贴', '汤圆'] },
  { file: 'porridge.svg', label: '粥糊', kind: 'bowl', palette: ['#FFF1C9', '#F6D98B', '#E0A63A'], keywords: ['粥', '小米', '燕麦', '米糊', '米粥', '南瓜粥', '燕麦粥', '糊糊', '米糊糊', '杂粮粥'] },
  { file: 'egg-pancake.svg', label: '蛋饼', kind: 'round', palette: ['#FFF0B8', '#F7CF63', '#7BAE4F'], keywords: ['鸡蛋饼', '蛋饼', '蔬菜饼', '玉米饼', '香蕉饼', '小饼', '软饼', '松饼', '煎饼', '薄饼'] },
  { file: 'egg-custard.svg', label: '蛋羹蒸蛋', kind: 'cup', palette: ['#FFF4C2', '#F9D96E', '#E9A83B'], keywords: ['蛋羹', '蒸蛋', '水蒸蛋', '炒蛋', '煎蛋', '蛋花', '蛋汤', '茶叶蛋', '鸡蛋', '鹌鹑蛋'] },
  { file: 'noodle.svg', label: '面条', kind: 'bowl', palette: ['#FFF6DD', '#F3DDA6', '#E36B4B'], keywords: ['面条', '小面', '汤面', '拌面', '意面', '炒面', '米粉', '河粉', '面片', '疙瘩汤', '龙须面'] },
  { file: 'rice.svg', label: '米饭', kind: 'pile', palette: ['#FFFFFF', '#EFEFEF', '#C9C9C9'], keywords: ['米饭', '软饭', '炒饭', '杂粮饭', '饭团', '蛋炒饭', '焖饭', '拌饭', '烩饭', '白米饭', '糯米'] },
  { file: 'fruit-red.svg', label: '红色水果', kind: 'fruit', palette: ['#FFE4E1', '#E5484D', '#5E9C3C'], keywords: ['苹果', '草莓', '樱桃', '桃子', '西红柿', '圣女果', '山楂', '石榴', '红枣'] },
  { file: 'fruit-yellow.svg', label: '黄色水果', kind: 'fruit', palette: ['#FFF7D1', '#F9C846', '#8A6D1B'], keywords: ['香蕉', '芒果', '橙子', '柚子', '菠萝', '柠檬', '橘子', '枇杷', '杏子', '木瓜', '榴莲'] },
  { file: 'fruit-green.svg', label: '绿色水果', kind: 'fruit', palette: ['#E8F6D8', '#8BC34A', '#4C7A2A'], keywords: ['猕猴桃', '葡萄', '青提', '牛油果', '梨', '蒸梨', '雪梨', '青苹果', '奇异果'] },
  { file: 'fruit-berry.svg', label: '浆果', kind: 'pile', palette: ['#E8E6FF', '#5B5BD6', '#2E2E7A'], keywords: ['蓝莓', '桑葚', '树莓', '蓝梅', '黑加仑', '浆果'] },
  { file: 'fruit-melon.svg', label: '瓜类水果', kind: 'slices', palette: ['#FFE0E0', '#F2546B', '#3E8E41'], keywords: ['西瓜', '哈密瓜', '甜瓜', '火龙果', '蜜瓜', '香瓜', '水果', '果盘', '水果拼盘'] },
  { file: 'yogurt.svg', label: '酸奶奶酪', kind: 'cup', palette: ['#FFFFFF', '#F1ECFF', '#B7A6F6'], keywords: ['酸奶', '奶酪', '芝士', '牛奶', '酸奶杯', '水果杯', '奶片', '奶酪片', '豆浆', '奶昔'] },
  { file: 'cake.svg', label: '蒸糕点心', kind: 'slices', palette: ['#FFF4E0', '#F4C98B', '#8B5A2B'], keywords: ['蛋糕', '蒸蛋糕', '小饼', '饼干', '点心', '燕麦饼', '山药糕', '红豆糕', '华夫饼', '小方'] },
  { file: 'sweet-potato.svg', label: '薯类', kind: 'pile', palette: ['#F8E7FF', '#A86BD6', '#E88D3C'], keywords: ['红薯', '紫薯', '山药', '土豆泥', '薯泥', '蒸红薯', '南瓜泥', '芋头', '玉米', '玉米粒', '土豆'] },
  { file: 'ribs.svg', label: '排骨', kind: 'pile', palette: ['#FFEBD9', '#B5532B', '#5E2A12'], keywords: ['排骨', '肋排', '红烧排骨', '清蒸排骨', '炖排骨', '焖排骨', '排骨汤', '猪蹄'] },
  { file: 'beef.svg', label: '牛肉', kind: 'pile', palette: ['#FFE8E0', '#A63D2F', '#4D1A12'], keywords: ['牛肉', '牛腩', '牛柳', '牛肉丸', '牛排', '牛肉粒', '羊肉', '土豆烧牛腩', '番茄牛肉'] },
  { file: 'chicken.svg', label: '鸡肉', kind: 'pile', palette: ['#FFF0D9', '#E0A15A', '#7A4A1E'], keywords: ['鸡肉', '鸡腿', '鸡翅', '鸡胸', '鸡丁', '鸡汤', '鸡肉丸', '鸭肉', '炖鸡', '鸡肉饼'] },
  { file: 'pork.svg', label: '猪肉', kind: 'pile', palette: ['#FFE9EC', '#E58F9B', '#8A3A47'], keywords: ['猪肉', '肉末', '肉丝', '肉丸', '里脊', '糖醋里脊', '肉饼', '肉松', '猪肝', '五花肉', '肉沫'] },
  { file: 'fish.svg', label: '鱼', kind: 'slices', palette: ['#E3F2FF', '#7FB6E6', '#2D5E8C'], keywords: ['鳕鱼', '三文鱼', '龙利鱼', '鲈鱼', '带鱼', '黄花鱼', '鱼片', '鱼肉', '清蒸鱼', '鱼汤', '鱼丸'] },
  { file: 'shrimp.svg', label: '虾', kind: 'pile', palette: ['#FFE9DE', '#F28B5B', '#B3401C'], keywords: ['虾仁', '鲜虾', '白灼虾', '虾滑', '大虾', '基围虾', '虾饼', '扇贝', '海鲜', '蒜蓉虾'] },
  { file: 'tofu.svg', label: '豆腐', kind: 'stack', palette: ['#FFFFFF', '#F4EFE4', '#C9B99A'], keywords: ['豆腐', '嫩豆腐', '麻婆豆腐', '家常豆腐', '豆腐汤', '豆腐饼', '豆干', '腐竹'] },
  { file: 'veg-green.svg', label: '绿叶菜', kind: 'pile', palette: ['#E9F7DF', '#6BBF59', '#2F6B2A'], keywords: ['西兰花', '菠菜', '青菜', '油菜', '生菜', '空心菜', '菜心', '芦笋', '西葫芦', '芹菜', '油麦菜', '时蔬', '蔬菜', '清炒'] },
  { file: 'veg-root.svg', label: '根茎菜', kind: 'slices', palette: ['#FFF0DC', '#F39C3D', '#8A4B0F'], keywords: ['胡萝卜', '白萝卜', '莲藕', '南瓜', '冬瓜', '萝卜', '洋葱', '茄子', '豆角', '四季豆'] },
  { file: 'veg-mushroom.svg', label: '菌菇', kind: 'round', palette: ['#F6EEE6', '#B08968', '#5A3E2B'], keywords: ['香菇', '蘑菇', '口蘑', '金针菇', '木耳', '菌菇', '平菇', '杏鲍菇'] },
  { file: 'soup-clear.svg', label: '清汤', kind: 'bowl', palette: ['#EAF7F0', '#B7E2CB', '#4E9F7B'], keywords: ['汤', '黄瓜汤', '蛋花汤', '紫菜汤', '番茄汤', '冬瓜汤', '白菜汤', '排骨汤', '肉丸汤', '玉米汤'] },
  { file: 'stirfry.svg', label: '家常炒菜', kind: 'pile', palette: ['#FFF1E0', '#E8833A', '#8C2F0B'], keywords: ['炒', '爆', '煎', '烧', '焖', '炖', '拌', '凉拌', '酸辣', '红烧', '烩', '地三鲜', '青椒', '麻婆'] },
  { file: 'default-baby.svg', label: '宝宝餐', kind: 'bowl', palette: ['#FFF3E6', '#FFD7A8', '#F2994A'], keywords: [] },
  { file: 'default-adult.svg', label: '大人菜', kind: 'round', palette: ['#EEF2FF', '#C7D2FE', '#4F46E5'], keywords: [] },
];

export function curatedUrl(file: string): string {
  return `${CURATED_URL_PREFIX}${file}`;
}

export const CURATED_KEYWORD_COUNT = new Set(CURATED_CATEGORIES.flatMap((c) => c.keywords)).size;

export interface ImageMatch {
  file: string;
  imageUrl: string;
  matchedKeyword: string;
}

/** 按菜名优先、主料其次稳定匹配（同一输入恒得同一结果）。 */
export function matchCuratedImage(name: string, ingredients: string[] = [], audience: 'BABY' | 'ADULT' = 'BABY'): ImageMatch {
  const entries = CURATED_CATEGORIES.flatMap((c) => c.keywords.map((k) => ({ k, file: c.file, order: CURATED_CATEGORIES.indexOf(c) })));
  // 长关键词优先；同长按分类顺序，保证稳定
  entries.sort((a, b) => b.k.length - a.k.length || a.order - b.order);
  for (const e of entries) {
    if (e.k.length >= 2 && name.includes(e.k)) return { file: e.file, imageUrl: curatedUrl(e.file), matchedKeyword: e.k };
  }
  for (const ing of ingredients) {
    for (const e of entries) {
      if (e.k.length >= 1 && ing.includes(e.k) && e.k.length >= (ing.length === 1 ? 1 : 2)) {
        return { file: e.file, imageUrl: curatedUrl(e.file), matchedKeyword: e.k };
      }
    }
  }
  const file = audience === 'ADULT' ? 'default-adult.svg' : 'default-baby.svg';
  return { file, imageUrl: curatedUrl(file), matchedKeyword: '默认' };
}
