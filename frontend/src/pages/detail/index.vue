<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { api, ApiError, type Schemas } from '../../api/client'
import { usePrivacy } from '../../stores/privacy'
import { useSession } from '../../stores/session'
import { cached, cacheRead, cacheWrite, copy, present, toast } from '../../services'
import { chooseAndUpload } from '../../media'
import { recipePayload } from '../../domain'
import { useAction } from '../../page'
import { useTheme } from '../../useTheme'
import DishDetail from '../../components/DishDetail.vue'
import AddRecipe from '../../components/AddRecipe.vue'
import PrivacyAuthModal from '../../components/PrivacyAuthModal.vue'
import StateBlock from '../../components/StateBlock.vue'
import OfflineBar from '../../components/OfflineBar.vue'
type Recipe = Schemas['RecipeDto']
type Dish = Schemas['MealPlanDishDto']
const session = useSession()
const privacyStore = usePrivacy()
const { themeClass } = useTheme()
const { busy, run } = useAction()
const recipe = ref<Recipe>()
const snapshot = ref<Dish>()
const schedule = ref(false)
const privacy = ref(false)
const loading = ref(true)
const recipeId = ref<number>()
const dishId = ref<number>()
const dish = computed(() => snapshot.value ? { ...snapshot.value, imageUrl: recipe.value?.imageUrl || snapshot.value.imageUrl } : recipe.value)
async function load() {
  loading.value = true
  try {
    if (!(await session.refresh()) || !session.user?.hasFamily) return
    if (dishId.value) {
      snapshot.value = cacheRead(session.familyKey + 'dish:' + dishId.value)
      recipeId.value = snapshot.value?.recipeId ?? undefined
    }
    const id = recipeId.value
    if (id) {
      try {
        recipe.value = await cached(session.familyKey + 'recipe:' + id,
          () => api('/recipes/{id}', 'GET', { params: { id } }), session.useCached)
      } catch (error) {
        if (!snapshot.value) throw error
      }
    }
  } catch (error) { present(error) }
  finally { loading.value = false }
}
onLoad(options => {
  if (options?.dish) dishId.value = Number(options.id)
  else recipeId.value = Number(options?.id)
  void load()
})
function photo() {
  privacy.value = false
  void run(async () => {
    if (!session.writable || !recipe.value) return
    const current = recipe.value
    const [imageUrl] = await chooseAndUpload(1, 'RECIPE_PHOTO')
    let editable = current
    if (!current.isFamilyCustom) {
      try { editable = await api('/recipes/{id}/copy-to-family', 'POST', { params: { id: current.id } }) }
      catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409) throw error
        const page = await api('/recipes', 'GET', { query: { scope: 'FAMILY', keyword: current.name, page: 1, pageSize: 20 } })
        const match = page.items.find(item => item.isFamilyCustom && item.name === current.name)
        if (!match) throw error
        editable = match
      }
      recipe.value = editable
    }
    const saved = await api('/recipes/{id}', 'PUT', {
      params: { id: editable.id },
      body: { ...recipePayload(editable), imageUrl, imageSource: 'USER_PHOTO' },
    })
    recipe.value = saved
    cacheWrite(session.familyKey + 'recipe:' + current.id, saved)
    cacheWrite(session.familyKey + 'recipe:' + saved.id, saved)
    toast('成品图已更新')
  })
}
function copySteps() {
  if (!dish.value) return
  const { name, steps, babyPrepNotes } = dish.value
  copy([name, steps, babyPrepNotes].filter(Boolean).join('\n'), '已复制做法')
}
</script>
<template>
  <view class="page" :class="themeClass">
    <OfflineBar @retry="load" />
    <StateBlock v-if="loading" loading />
    <DishDetail v-else-if="dish" :dish="dish" :source="recipe?.imageSource"
      :editable-photo="session.writable && !!recipe && !busy" @photo="privacy = true" />
    <StateBlock v-else title="暂无可查看的做法" />
    <view v-if="dish" class="row detail-actions">
      <button class="strong" @tap="copySteps">复制做法</button>
      <button v-if="session.writable && recipe && !recipe.isDraft" :class="{ primary: !schedule && !privacy }" @tap="schedule = true">加入菜单</button>
    </view>
    <AddRecipe v-if="schedule && recipe" :recipe-id="recipe.id"
      :default-diner="recipe.targetAudience === 'ADULT_ONLY' ? 'ADULT' : 'BABY'"
      @close="schedule = false" @saved="schedule = false; toast('已加入菜单')" />
    <PrivacyAuthModal v-if="privacy && session.writable" @close="privacy = false" @agreed="photo" />
    <PrivacyAuthModal
      v-if="privacyStore.open"
      :title="privacyStore.title"
      :description="privacyStore.description"
      :confirm-text="privacyStore.confirmText"
      @close="privacyStore.disagree()"
      @agreed="privacyStore.agree()"
    />
  </view>
</template>
<style scoped>.detail-actions { margin-top: var(--section-gap); }</style>
