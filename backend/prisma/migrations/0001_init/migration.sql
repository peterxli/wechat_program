-- ============================================================================
-- 宝宝每日食谱微信小程序 V1.0 数据库 Schema 契约（标准 MySQL 8.0）
-- Delivery Order: DO-2026-0004 | Version: 1.0.0
-- Rule:
--   1. 标准 MySQL 8.0 语法（utf8mb4_0900_ai_ci），同时兼容微信云托管 MySQL 与自建 MySQL；
--   2. 全部家庭业务表强制携带 family_id 实现多租户隔离；
--   3. 菜单与库存带乐观锁 version 字段，历史菜单保留 dish_snapshot_json 防止删菜影响周回顾。
-- ============================================================================

-- 1. 微信用户表
CREATE TABLE users (
    id              BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    openid          VARCHAR(64)  NOT NULL UNIQUE,
    unionid         VARCHAR(64)  NULL,
    nickname        VARCHAR(64)  NOT NULL DEFAULT '家庭成员',
    avatar_url      VARCHAR(512) NOT NULL DEFAULT '',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. 家庭共享空间（多租户根实体）
CREATE TABLE families (
    id              BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name            VARCHAR(64)  NOT NULL,
    creator_user_id BIGINT       NOT NULL,
    invite_code     VARCHAR(32)  NOT NULL UNIQUE,
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_families_creator FOREIGN KEY (creator_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. 家庭成员关系表（支持一用户多家庭 & 平等夫妻管理员 / 只读长辈阿姨）
CREATE TABLE family_members (
    id              BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    family_id       BIGINT       NOT NULL,
    user_id         BIGINT       NOT NULL,
    role            VARCHAR(16)  NOT NULL DEFAULT 'ADMIN', -- ADMIN | READONLY
    relation_label  VARCHAR(32)  NOT NULL DEFAULT '家人',   -- 爸爸/妈妈/奶奶/阿姨
    joined_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_family_user (family_id, user_id),
    KEY idx_fm_user (user_id),
    CONSTRAINT fk_fm_family FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE,
    CONSTRAINT fk_fm_user   FOREIGN KEY (user_id)   REFERENCES users(id)    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. 家庭邀请码记录（支持按角色生成可分享邀请卡片）
CREATE TABLE family_invites (
    id              BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    family_id       BIGINT       NOT NULL,
    token           VARCHAR(64)  NOT NULL UNIQUE,
    target_role     VARCHAR(16)  NOT NULL DEFAULT 'ADMIN', -- ADMIN | READONLY
    relation_label  VARCHAR(32)  NOT NULL DEFAULT '配偶',
    created_by      BIGINT       NOT NULL,
    expires_at      DATETIME(3)  NOT NULL,
    used_by         BIGINT       NULL,
    used_at         DATETIME(3)  NULL,
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_fi_family FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 5. 宝宝档案（1:N 预留多宝宝扩展，一期每家庭默认活跃 1 个宝宝）
CREATE TABLE babies (
    id                      BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    family_id               BIGINT       NOT NULL,
    nickname                VARCHAR(32)  NOT NULL,
    birth_date              DATE         NOT NULL,
    seasoning_stage         VARCHAR(24)  NOT NULL DEFAULT 'LIGHT_SALT', -- NO_SALT | LIGHT_SALT | FAMILY_LIGHT
    allergens_json          JSON         NOT NULL, -- 标准食材名数组 ["芒果", ...]
    banned_ingredients_json JSON         NOT NULL, -- 绝对不吃/拉黑 ["苦瓜", ...]
    hidden_ingredients_json JSON         NOT NULL, -- 不太爱吃/藏着吃 ["胡萝卜", ...]
    is_primary              BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at              DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at              DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    KEY idx_babies_family (family_id),
    CONSTRAINT fk_babies_family FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 6. 大人晚餐偏好（仅晚餐）
CREATE TABLE adult_preferences (
    family_id             BIGINT      NOT NULL PRIMARY KEY,
    diner_count           INT         NOT NULL DEFAULT 2,       -- 1..8
    dish_count_rule       VARCHAR(16) NOT NULL DEFAULT '2_3',   -- 1 | 2 | 2_3 | 3 | 4
    include_staple        BOOLEAN     NOT NULL DEFAULT FALSE,   -- 默认是否做主食
    flavor_tags_json      JSON        NOT NULL,                 -- ["HOME_LIGHT","SOUR_SPICY",...]
    taboo_ingredients_json JSON       NOT NULL,                 -- ["香菜", ...]
    updated_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_ap_family FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 7. 平台标准食材词典（归一化去重、营养五大类、过敏原精准匹配核心）
CREATE TABLE ingredients (
    id                 BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    std_name           VARCHAR(32)  NOT NULL UNIQUE,
    storage_category   VARCHAR(24)  NOT NULL, -- MEAT_EGG_SEAFOOD | FRESH_VEG | FRUIT_DAIRY | FROZEN_SEMI | GRAIN_DRY
    nutrition_group    VARCHAR(24)  NOT NULL, -- RED_MEAT | WHITE_MEAT | FISH_SHRIMP | EGG_DAIRY_BEAN | VEG_FRUIT | SEASONING
    is_basic_seasoning BOOLEAN      NOT NULL DEFAULT FALSE,
    is_core_shared     BOOLEAN      NOT NULL DEFAULT FALSE, -- 是否可作为晚餐一锅出核心复用食材
    default_frozen     BOOLEAN      NOT NULL DEFAULT FALSE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 8. 食材同义词/别名映射表（如 "有机西兰花" -> "西兰花", "猪肋排" -> "排骨"）
CREATE TABLE ingredient_aliases (
    id            BIGINT      NOT NULL AUTO_INCREMENT PRIMARY KEY,
    ingredient_id BIGINT      NOT NULL,
    alias_name    VARCHAR(64) NOT NULL UNIQUE,
    CONSTRAINT fk_ia_ing FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 9. 家庭轻量化三档库存（带乐观锁防夫妻并发覆盖）
CREATE TABLE family_inventory (
    id            BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    family_id     BIGINT       NOT NULL,
    ingredient_id BIGINT       NULL,
    std_name      VARCHAR(32)  NOT NULL,
    display_name  VARCHAR(64)  NOT NULL,
    category      VARCHAR(24)  NOT NULL, -- MEAT_EGG_SEAFOOD | FRESH_VEG | FRUIT_DAIRY | FROZEN_SEMI | GRAIN_DRY
    status        VARCHAR(16)  NOT NULL DEFAULT 'PLENTY', -- PLENTY(有) | LOW(快没了) | OUT(用完了)
    note_tag      VARCHAR(64)  NOT NULL DEFAULT '',
    version       INT          NOT NULL DEFAULT 1,
    updated_by    BIGINT       NULL,
    created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_inv_family_std (family_id, std_name),
    KEY idx_inv_family_status (family_id, status, updated_at DESC),
    CONSTRAINT fk_inv_family FOREIGN KEY (family_id)     REFERENCES families(id)    ON DELETE CASCADE,
    CONSTRAINT fk_inv_ing    FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 10. 菜谱库（family_id IS NULL 为平台精选基础库；非 NULL 为自家菜谱库）
CREATE TABLE recipes (
    id                  BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    family_id           BIGINT       NULL,
    name                VARCHAR(64)  NOT NULL,
    image_url           VARCHAR(512) NOT NULL DEFAULT '',
    image_source        VARCHAR(16)  NOT NULL DEFAULT 'CURATED', -- CURATED | USER_PHOTO | AI_CACHED
    target_audience     VARCHAR(24)  NOT NULL, -- BABY_ONLY | ADULT_ONLY | ONE_POT_BOTH
    meal_types_json     JSON         NOT NULL, -- ["BREAKFAST","AM_SNACK","LUNCH","PM_SNACK","DINNER"]
    maker_styles_json   JSON         NOT NULL, -- ["COUPLE_QUICK","GRANDMA_HOME","AUNTIE_DINNER"]
    flavor_tags_json    JSON         NOT NULL, -- ["HOME_LIGHT", ...]
    min_age_months      INT          NOT NULL DEFAULT 12,
    is_frozen_semi      BOOLEAN      NOT NULL DEFAULT FALSE,
    supports_hidden_veg BOOLEAN      NOT NULL DEFAULT FALSE,
    cook_minutes        INT          NOT NULL DEFAULT 20,
    ingredients_json    JSON         NOT NULL, -- [{"name":"排骨","stdName":"排骨","amount":"适量","nutritionGroup":"RED_MEAT","storageCategory":"MEAT_EGG_SEAFOOD"}]
    steps               TEXT         NOT NULL,
    baby_prep_notes     TEXT         NOT NULL,
    is_draft            BOOLEAN      NOT NULL DEFAULT FALSE,
    deleted_at          DATETIME(3)  NULL,
    created_by          BIGINT       NULL,
    created_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    KEY idx_recipes_family (family_id, deleted_at),
    CONSTRAINT fk_recipes_family FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 11. 每日五餐计划（每家庭每天每餐次唯一，带乐观锁 version）
CREATE TABLE meal_plans (
    id                     BIGINT      NOT NULL AUTO_INCREMENT PRIMARY KEY,
    family_id              BIGINT      NOT NULL,
    plan_date              DATE        NOT NULL,
    meal_type              VARCHAR(16) NOT NULL, -- BREAKFAST | AM_SNACK | LUNCH | PM_SNACK | DINNER
    maker_label            VARCHAR(24) NOT NULL, -- 夫妻快手 | 随手准备 | 奶奶制作 | 阿姨制作
    adult_include_staple   BOOLEAN     NOT NULL DEFAULT FALSE,
    shared_ingredients_json JSON       NOT NULL, -- 晚餐一锅出共用核心食材 ["排骨","西兰花"]
    plan_source            VARCHAR(24) NOT NULL DEFAULT 'HYBRID_AI', -- HYBRID_AI | RULE_FALLBACK | FRIDGE_CLEAR | MANUAL
    version                INT         NOT NULL DEFAULT 1,
    updated_by             BIGINT      NULL,
    created_at             DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at             DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_meal_family_date_type (family_id, plan_date, meal_type),
    KEY idx_meal_family_date (family_id, plan_date),
    CONSTRAINT fk_meal_family FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 12. 餐次菜品明细（含快照，保证删自家菜谱不影响历史周回顾）
CREATE TABLE meal_plan_dishes (
    id                         BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    family_id                  BIGINT       NOT NULL,
    meal_plan_id               BIGINT       NOT NULL,
    recipe_id                  BIGINT       NULL,
    diner_target               VARCHAR(16)  NOT NULL, -- BABY | ADULT
    sort_order                 INT          NOT NULL DEFAULT 0,
    dish_snapshot_json         JSON         NOT NULL, -- {name,imageUrl,isFrozenSemi,ingredients,steps,babyPrepNotes,supportsHiddenVeg}
    hidden_matched_json        JSON         NOT NULL, -- ["胡萝卜"] 命中藏着吃标签
    conflict_reasons_json      JSON         NOT NULL, -- D6 红线变更冲突标记 ["过敏原:芒果"]
    created_at                 DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_mpd_plan (meal_plan_id),
    KEY idx_mpd_family_recipe (family_id, recipe_id),
    CONSTRAINT fk_mpd_family FOREIGN KEY (family_id)    REFERENCES families(id)   ON DELETE CASCADE,
    CONSTRAINT fk_mpd_plan   FOREIGN KEY (meal_plan_id) REFERENCES meal_plans(id) ON DELETE CASCADE,
    CONSTRAINT fk_mpd_recipe FOREIGN KEY (recipe_id)    REFERENCES recipes(id)    ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 13. 双向吃后反馈（宝宝/大人分别记录）
CREATE TABLE meal_feedbacks (
    id                BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    family_id         BIGINT       NOT NULL,
    meal_plan_dish_id BIGINT       NOT NULL,
    recipe_id         BIGINT       NULL,
    dish_name         VARCHAR(64)  NOT NULL,
    diner_target      VARCHAR(16)  NOT NULL, -- BABY | ADULT
    rating            VARCHAR(16)  NOT NULL, -- LOVED | NORMAL | REJECTED
    remark            VARCHAR(120) NOT NULL DEFAULT '',
    created_by        BIGINT       NOT NULL,
    created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_fb_dish_target (meal_plan_dish_id, diner_target),
    KEY idx_fb_family_time (family_id, created_at DESC),
    CONSTRAINT fk_fb_family FOREIGN KEY (family_id)         REFERENCES families(id)        ON DELETE CASCADE,
    CONSTRAINT fk_fb_dish   FOREIGN KEY (meal_plan_dish_id) REFERENCES meal_plan_dishes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 14. 买菜清单临时手动补充项 & 已有项强行移回待购记录
CREATE TABLE grocery_manual_items (
    id           BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    family_id    BIGINT       NOT NULL,
    name         VARCHAR(64)  NOT NULL,
    category     VARCHAR(24)  NOT NULL DEFAULT 'GRAIN_DRY',
    is_override  BOOLEAN      NOT NULL DEFAULT FALSE, -- TRUE 表示将库存「有」手动移回「仍要买」
    checked      BOOLEAN      NOT NULL DEFAULT FALSE,
    created_by   BIGINT       NOT NULL,
    created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_gmi_family (family_id),
    CONSTRAINT fk_gmi_family FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 15. 微信一次性订阅提醒配置与推送额度记账
CREATE TABLE reminder_settings (
    id                   BIGINT      NOT NULL AUTO_INCREMENT PRIMARY KEY,
    family_id            BIGINT      NOT NULL,
    user_id              BIGINT      NOT NULL,
    daily_enabled        BOOLEAN     NOT NULL DEFAULT TRUE,
    daily_time           VARCHAR(5)  NOT NULL DEFAULT '20:30', -- HH:mm
    daily_quota          INT         NOT NULL DEFAULT 0,       -- 一次性订阅剩余次数
    weekly_enabled       BOOLEAN     NOT NULL DEFAULT TRUE,
    weekly_day_of_week   INT         NOT NULL DEFAULT 7,       -- 1=周一..7=周日
    weekly_time          VARCHAR(5)  NOT NULL DEFAULT '19:00',
    weekly_quota         INT         NOT NULL DEFAULT 0,
    last_daily_sent_date DATE        NULL,
    last_weekly_sent_date DATE       NULL,
    updated_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_rem_family_user (family_id, user_id),
    CONSTRAINT fk_rem_family FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE,
    CONSTRAINT fk_rem_user   FOREIGN KEY (user_id)   REFERENCES users(id)    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 16. 商业化订阅与权益预留表（阶段一默认免费开放全功能，阶段二零改动启用）
CREATE TABLE family_subscriptions (
    family_id          BIGINT      NOT NULL PRIMARY KEY,
    plan_code          VARCHAR(32) NOT NULL DEFAULT 'FREE_TRIAL', -- FREE_TRIAL | PRO_FAMILY
    ai_quota_monthly   INT         NOT NULL DEFAULT 9999,
    max_babies         INT         NOT NULL DEFAULT 3,
    expired_at         DATETIME(3) NULL,
    updated_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_sub_family FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
