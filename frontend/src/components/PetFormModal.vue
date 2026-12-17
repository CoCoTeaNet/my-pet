<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NModal, NInput, NInputNumber, NButton } from 'naive-ui'
import DateField from '@/components/DateField.vue'
import api from '@/api'
import type { Pet } from '@/types'
import { useUiStore } from '@/stores/ui'
import { resolveUrl } from '@/platform'
import { ageText } from '@/utils/time'

const props = defineProps<{ show: boolean; pet: Pet | null }>()
const emit = defineEmits<{
  (e: 'update:show', v: boolean): void
  (e: 'saved', pet: Pet): void
}>()

const ui = useUiStore()
const isEdit = computed(() => !!props.pet)

const form = ref({
  name: '',
  breed: '',
  gender: '' as '' | 'male' | 'female',
  birth_date: '',
  adoption_date: '',
  weight: null as number | null,
  notes: '',
})
const birthAge = computed(() => ageText(form.value.birth_date))
const nameError = ref('')
const avatarError = ref('')
const formError = ref('')
const avatarFile = ref<File | null>(null)
const avatarPreview = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const submitting = ref(false)

watch(
  () => props.show,
  (v) => {
    if (!v) return
    nameError.value = ''
    avatarError.value = ''
    formError.value = ''
    avatarFile.value = null
    if (props.pet) {
      form.value = {
        name: props.pet.name,
        breed: props.pet.breed || '',
        gender: (props.pet.gender || '') as '' | 'male' | 'female',
        birth_date: props.pet.birth_date || '',
        adoption_date: props.pet.adoption_date || '',
        weight: props.pet.weight ?? null,
        notes: props.pet.notes || '',
      }
      avatarPreview.value = resolveUrl(props.pet.avatar_url || '')
    } else {
      form.value = {
        name: '',
        breed: '',
        gender: '',
        birth_date: '',
        adoption_date: '',
        weight: null,
        notes: '',
      }
      avatarPreview.value = ''
    }
  },
)

function validateName() {
  nameError.value = form.value.name.trim() ? '' : '请输入名字'
}

function onPickAvatar() {
  fileInput.value?.click()
}

async function compressImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    let blob: Blob | null = null
    for (const quality of [0.85, 0.7, 0.55]) {
      blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (blob && blob.size <= 900 * 1024) break
    }
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}

async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  input.value = ''
  if (!f) return
  if (!f.type.startsWith('image/')) {
    avatarError.value = '请选择图片文件'
    return
  }
  if (f.size > 20 * 1024 * 1024) {
    avatarError.value = '图片不能超过 20MB'
    return
  }
  avatarError.value = ''
  const compressed = await compressImage(f)
  if (compressed.size > 2 * 1024 * 1024) {
    avatarError.value = '头像不能超过 2MB'
    return
  }
  avatarFile.value = compressed
  avatarPreview.value = URL.createObjectURL(compressed)
}

async function uploadAvatar(petId: string) {
  if (!avatarFile.value) return
  const fd = new FormData()
  fd.append('file', avatarFile.value)
  await api.post(`/pets/${petId}/avatar`, fd)
}

async function submit() {
  validateName()
  if (nameError.value || avatarError.value || submitting.value) return
  submitting.value = true
  formError.value = ''
  let pet: Pet
  try {
    const body = {
      name: form.value.name.trim(),
      breed: form.value.breed.trim(),
      gender: form.value.gender,
      birth_date: form.value.birth_date || '',
      adoption_date: form.value.adoption_date || '',
      weight: form.value.weight ?? 0,
      notes: form.value.notes.trim(),
    }
    if (isEdit.value && props.pet) {
      const { data } = await api.put(`/pets/${props.pet.id}`, body)
      pet = data
    } else {
      const { data } = await api.post('/pets', body)
      pet = data
    }
  } catch (err) {
    formError.value = (err as Error).message
    submitting.value = false
    return
  }

  // 宠物已保存成功，头像上传失败不影响保存结果
  let avatarFail = ''
  try {
    await uploadAvatar(pet.id)
  } catch (err) {
    avatarFail = (err as Error).message
  }

  submitting.value = false
  emit('update:show', false)
  emit('saved', pet)
  if (avatarFail) ui.showBanner(`头像上传失败：${avatarFail}`)
}
</script>

<template>
  <n-modal
    :show="show"
    @update:show="emit('update:show', $event)"
    preset="card"
    :title="isEdit ? '编辑宠物' : '添加宠物'"
    :style="{ width: 'calc(100vw - 32px)', maxWidth: '480px', borderRadius: '12px' }"
    :bordered="false"
  >
    <div class="field-item avatar-field">
      <div class="avatar-upload" role="button" @click="onPickAvatar">
        <img v-if="avatarPreview" :src="avatarPreview" class="avatar avatar-72" alt="头像" />
        <div v-else class="avatar-fallback avatar-72 avatar-empty">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="4" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <polyline points="21 15 16 10 5 21" />
          </svg>
        </div>
      </div>
      <div class="avatar-tip">点击上传头像（自动压缩）</div>
      <div v-if="avatarError" class="field-error">{{ avatarError }}</div>
      <input ref="fileInput" type="file" accept="image/*" hidden @change="onFileChange" />
    </div>

    <div class="field-item">
      <label class="field-label">名字 <span class="required">*</span></label>
      <n-input v-model:value="form.name" placeholder="请输入名字" :maxlength="20" @blur="validateName" />
      <div v-if="nameError" class="field-error">{{ nameError }}</div>
    </div>

    <div class="field-item">
      <label class="field-label">品种</label>
      <n-input v-model:value="form.breed" placeholder="如：金毛、英短" :maxlength="30" />
    </div>

    <div class="field-item">
      <label class="field-label">性别</label>
      <div class="chip-group">
        <button
          type="button"
          class="gender-chip gender-chip-male"
          :class="{ active: form.gender === 'male' }"
          @click="form.gender = 'male'"
        >
          <span class="gender-symbol">♂</span>男孩
        </button>
        <button
          type="button"
          class="gender-chip gender-chip-female"
          :class="{ active: form.gender === 'female' }"
          @click="form.gender = 'female'"
        >
          <span class="gender-symbol">♀</span>女孩
        </button>
      </div>
    </div>

    <div class="field-item">
      <label class="field-label">生日</label>
      <date-field v-model="form.birth_date" type="date" />
      <div v-if="birthAge" class="field-hint">当前年龄：{{ birthAge }}</div>
    </div>

    <div class="field-item">
      <label class="field-label">领养日期</label>
      <date-field v-model="form.adoption_date" type="date" />
    </div>

    <div class="field-item">
      <label class="field-label">体重（kg）</label>
      <n-input-number v-model:value="form.weight" :min="0" :max="200" placeholder="如：5.2" style="width: 100%" />
    </div>

    <div class="field-item">
      <label class="field-label">备注</label>
      <n-input v-model:value="form.notes" type="textarea" :rows="3" placeholder="性格、喜好、注意事项等" :maxlength="200" />
    </div>

    <div v-if="formError" class="field-error form-error">{{ formError }}</div>

    <n-button type="primary" block :loading="submitting" class="submit-btn" @click="submit">保存</n-button>
  </n-modal>
</template>

<style scoped>
.avatar-field {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.avatar-upload {
  cursor: pointer;
}

.avatar-72 {
  width: 72px;
  height: 72px;
  font-size: 24px;
}

.avatar-empty {
  color: var(--text-sub);
}

.avatar-tip {
  font-size: 12px;
  color: var(--text-sub);
  margin-top: 6px;
}

.required {
  color: var(--danger);
}

.gender-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 18px;
  border-radius: 999px;
  font-size: 14px;
  background: #f5f5f5;
  color: var(--text-mid);
  border: 1px solid transparent;
  transition: background 0.15s cubic-bezier(0.4, 0, 0.2, 1), color 0.15s cubic-bezier(0.4, 0, 0.2, 1),
    border-color 0.15s cubic-bezier(0.4, 0, 0.2, 1);
}

.gender-chip .gender-symbol {
  font-size: 15px;
  line-height: 1;
}

.gender-chip-male.active {
  background: #eef4ff;
  color: #3f74d1;
  border-color: #c9dcff;
  font-weight: 500;
}

.gender-chip-female.active {
  background: #fdf0f4;
  color: #cf5f82;
  border-color: #f7ccd9;
  font-weight: 500;
}

.field-hint {
  font-size: 12px;
  color: var(--text-sub);
  margin-top: 4px;
}

.form-error {
  margin-top: 12px;
}

.submit-btn {
  margin-top: 20px;
}
</style>
