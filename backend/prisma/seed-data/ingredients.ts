// 平台标准食材词典（纯公共数据）。
// 存储分类：M=MEAT_EGG_SEAFOOD V=FRESH_VEG F=FRUIT_DAIRY Z=FROZEN_SEMI G=GRAIN_DRY
// 营养分组：R=RED_MEAT W=WHITE_MEAT S=FISH_SHRIMP E=EGG_DAIRY_BEAN V=VEG_FRUIT X=SEASONING
// 标记：c=核心一锅出复用食材 f=默认冷冻 b=基础调味料

export type StorageCategory = 'MEAT_EGG_SEAFOOD' | 'FRESH_VEG' | 'FRUIT_DAIRY' | 'FROZEN_SEMI' | 'GRAIN_DRY';
export type NutritionGroup = 'RED_MEAT' | 'WHITE_MEAT' | 'FISH_SHRIMP' | 'EGG_DAIRY_BEAN' | 'VEG_FRUIT' | 'SEASONING';

const ST: Record<string, StorageCategory> = {
  M: 'MEAT_EGG_SEAFOOD',
  V: 'FRESH_VEG',
  F: 'FRUIT_DAIRY',
  Z: 'FROZEN_SEMI',
  G: 'GRAIN_DRY',
};
const NG: Record<string, NutritionGroup> = {
  R: 'RED_MEAT',
  W: 'WHITE_MEAT',
  S: 'FISH_SHRIMP',
  E: 'EGG_DAIRY_BEAN',
  V: 'VEG_FRUIT',
  X: 'SEASONING',
};

export interface IngredientSeed {
  stdName: string;
  storageCategory: StorageCategory;
  nutritionGroup: NutritionGroup;
  isBasicSeasoning: boolean;
  isCoreShared: boolean;
  defaultFrozen: boolean;
}

// 格式：std|存储|营养|标记
const RAW = `
排骨|M|R|c
猪肉|M|R|c
猪里脊|M|R|c
猪肉末|M|R|c
猪肝|M|R|
牛肉|M|R|c
牛里脊|M|R|c
牛腩|M|R|c
牛肉末|M|R|c
羊肉|M|R|c
鸡肉|M|W|c
鸡胸肉|M|W|c
鸡腿肉|M|W|c
鸡翅|M|W|c
鸡肉末|M|W|c
鸭肉|M|W|c
虾仁|M|S|cf
鲜虾|M|S|c
鳕鱼|M|S|cf
三文鱼|M|S|cf
龙利鱼|M|S|cf
鲈鱼|M|S|c
带鱼|M|S|c
黄花鱼|M|S|c
扇贝肉|M|S|cf
鸡蛋|M|E|
鹌鹑蛋|M|E|
牛奶|F|E|
酸奶|F|E|
奶酪|F|E|
豆浆|F|E|
豆腐|V|E|c
嫩豆腐|V|E|c
腐竹|G|E|
西兰花|V|V|c
菜花|V|V|c
菠菜|V|V|c
青菜|V|V|c
油麦菜|V|V|
生菜|V|V|
白菜|V|V|c
娃娃菜|V|V|c
圆白菜|V|V|c
空心菜|V|V|
胡萝卜|V|V|c
黄瓜|V|V|c
西红柿|V|V|c
土豆|V|V|c
南瓜|V|V|c
豆角|V|V|c
山药|V|V|c
茄子|V|V|c
青椒|V|V|
彩椒|V|V|
洋葱|V|V|
香菇|V|V|c
金针菇|V|V|
口蘑|V|V|c
冬瓜|V|V|c
丝瓜|V|V|c
莴笋|V|V|
芦笋|V|V|
西葫芦|V|V|c
红薯|V|V|c
紫薯|V|V|c
莲藕|V|V|c
苦瓜|V|V|
芹菜|V|V|
香菜|V|V|
豌豆|V|V|
白萝卜|V|V|c
毛豆|V|V|
玉米粒|Z|V|f
木耳|G|V|
海带|G|V|
紫菜|G|V|
苹果|F|V|
香蕉|F|V|
梨|F|V|
橙子|F|V|
蓝莓|F|V|
草莓|F|V|
芒果|F|V|
猕猴桃|F|V|
火龙果|F|V|
葡萄|F|V|
西瓜|F|V|
哈密瓜|F|V|
桃子|F|V|
牛油果|F|V|
柚子|F|V|
樱桃|F|V|
木瓜|F|V|
圣女果|F|V|
柠檬|F|V|
奶香黑芝麻馒头|Z|X|f
手工鲜肉小馄饨|Z|R|f
蔬菜小包子|Z|V|f
奶香小花卷|Z|X|f
手工肉丸|Z|R|f
牛肉丸|Z|R|f
虾滑|Z|S|f
蔬菜水饺|Z|V|f
大米|G|X|
高铁米粉|G|X|
小米|G|X|
糯米|G|X|
燕麦|G|X|
面粉|G|X|
面条|G|X|
吐司|G|X|
馒头|G|X|
藜麦|G|X|
黑芝麻|G|X|
淀粉|G|X|
盐|G|X|b
酱油|G|X|b
宝宝酱油|G|X|b
食用油|G|X|b
料酒|G|X|b
葱|V|X|b
姜|V|X|b
蒜|V|X|b
醋|G|X|
白糖|G|X|
香油|G|X|
胡椒粉|G|X|
蚝油|G|X|
番茄酱|G|X|
干辣椒|G|X|
豆瓣酱|G|X|
`;

export const INGREDIENTS: IngredientSeed[] = RAW.trim()
  .split('\n')
  .map((line) => {
    const [stdName, s, g, flags = ''] = line.split('|');
    return {
      stdName: stdName!,
      storageCategory: ST[s!]!,
      nutritionGroup: NG[g!]!,
      isBasicSeasoning: flags.includes('b'),
      isCoreShared: flags.includes('c'),
      defaultFrozen: flags.includes('f'),
    };
  });

// 同义词/别名 -> 标准名
const ALIAS_RAW = `
有机西兰花:西兰花 西蓝花:西兰花 绿花菜:西兰花 西兰花朵:西兰花
猪肋排:排骨 肋排:排骨 小排:排骨 排骨段:排骨 猪排骨:排骨 精排:排骨
猪瘦肉:猪肉 五花肉:猪肉 瘦肉:猪肉 猪前腿肉:猪肉 梅花肉:猪肉
里脊:猪里脊 猪里脊肉:猪里脊 肉末:猪肉末 绞肉:猪肉末 猪绞肉:猪肉末 肉糜:猪肉末
黑芝麻馒头:奶香黑芝麻馒头 芝麻馒头:奶香黑芝麻馒头 奶香馒头:奶香黑芝麻馒头
脱皮玉米粒:玉米粒 甜玉米粒:玉米粒 玉米:玉米粒 玉米粒冷冻:玉米粒 速冻玉米粒:玉米粒
鲜鸡蛋:鸡蛋 土鸡蛋:鸡蛋 柴鸡蛋:鸡蛋 蛋:鸡蛋 鸡蛋液:鸡蛋 蛋液:鸡蛋
番茄:西红柿 洋柿子:西红柿 马铃薯:土豆 洋芋:土豆 四季豆:豆角 豇豆:豆角 芸豆:豆角
小油菜:青菜 上海青:青菜 油菜:青菜 小白菜:青菜 大白菜:白菜 包菜:圆白菜 卷心菜:圆白菜 甘蓝:圆白菜
红萝卜:胡萝卜 地瓜:红薯 番薯:红薯 鲜香菇:香菇 冬菇:香菇 蘑菇:口蘑 白蘑菇:口蘑
冷冻虾仁:虾仁 青虾仁:虾仁 虾:鲜虾 大虾:鲜虾 基围虾:鲜虾 对虾:鲜虾
银鳕鱼:鳕鱼 鳕鱼块:鳕鱼 龙利鱼柳:龙利鱼 巴沙鱼:龙利鱼 鲑鱼:三文鱼 三文鱼块:三文鱼
鸡胸:鸡胸肉 鸡腿:鸡腿肉 琵琶腿:鸡腿肉 鸡中翅:鸡翅 牛柳:牛里脊 牛肉片:牛肉
纯牛奶:牛奶 鲜牛奶:牛奶 全脂牛奶:牛奶 宝宝牛奶:牛奶 原味酸奶:酸奶 无糖酸奶:酸奶 希腊酸奶:酸奶
婴儿米粉:高铁米粉 宝宝米粉:高铁米粉 婴儿高铁米粉:高铁米粉 芝士:奶酪 奶酪片:奶酪 宝宝奶酪:奶酪 北豆腐:豆腐 老豆腐:豆腐 南豆腐:嫩豆腐 内酯豆腐:嫩豆腐
生抽:酱油 老抽:酱油 儿童酱油:宝宝酱油 减盐酱油:宝宝酱油 植物油:食用油 橄榄油:食用油 菜籽油:食用油 玉米油:食用油
小葱:葱 大葱:葱 葱花:葱 葱段:葱 生姜:姜 姜片:姜 姜丝:姜 姜末:姜
大蒜:蒜 蒜末:蒜 蒜蓉:蒜 蒜瓣:蒜 蒜片:蒜 黄酒:料酒 食盐:盐 精盐:盐 少许盐:盐
小番茄:圣女果 奇异果:猕猴桃 鳄梨:牛油果 红心火龙果:火龙果 甜瓜:哈密瓜 黄小米:小米
米饭:大米 白米:大米 粳米:大米 挂面:面条 龙须面:面条 燕麦片:燕麦 即食燕麦:燕麦 全麦吐司:吐司
紫薯泥:紫薯 铁棍山药:山药 嫩玉米:玉米粒 青豆:豌豆 荷兰豆:豌豆 白玉菇:金针菇 洋葱头:洋葱
芝麻:黑芝麻 熟黑芝麻:黑芝麻 玉米淀粉:淀粉 生粉:淀粉 白醋:醋 陈醋:醋 白砂糖:白糖 冰糖:白糖 芝麻油:香油
番茄沙司:番茄酱 辣椒干:干辣椒 郫县豆瓣:豆瓣酱 紫菜片:紫菜 干木耳:木耳 黑木耳:木耳
`;

export const ALIASES: Array<{ alias: string; std: string }> = ALIAS_RAW.trim()
  .split(/\s+/)
  .map((pair) => {
    const [alias, std] = pair.split(':');
    return { alias: alias!, std: std! };
  });

/** 主食类标准食材：计入食材多样性，但不计入「五大类」营养分布，也不参与「核心复用」 */
export const STAPLE_STD = new Set([
  '大米', '小米', '糯米', '燕麦', '面粉', '面条', '吐司', '馒头', '藜麦', '奶香黑芝麻馒头', '奶香小花卷',
]);
