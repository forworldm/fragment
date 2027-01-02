package com.example.codepop.ui.category;

import android.annotation.SuppressLint;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.example.codepop.R;
import com.example.codepop.databinding.ItemCategoryBinding;
import com.example.codepop.application.order.ReorderPlanner;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

final class CategoryAdapter extends RecyclerView.Adapter<CategoryAdapter.ViewHolder> {
    static final class Item {
        final UUID id;
        final String name;
        final int accountCount;
        final boolean draggable;

        Item(UUID id, String name, int accountCount, boolean draggable) {
            this.id = id;
            this.name = name;
            this.accountCount = accountCount;
            this.draggable = draggable;
        }
    }

    interface Listener {
        void onEdit(Item item);
        void onDelete(Item item);
        void onStartDrag(RecyclerView.ViewHolder holder);
    }

    private final List<Item> items = new ArrayList<>();
    private final Listener listener;

    CategoryAdapter(Listener listener) {
        this.listener = listener;
    }

    void submit(List<Item> updated) {
        items.clear();
        items.addAll(updated);
        notifyDataSetChanged();
    }

    void move(int from, int to) {
        if (ReorderPlanner.moveItem(items, from, to)) {
            notifyItemMoved(from, to);
        }
    }

    List<UUID> currentIds() {
        List<UUID> ids = new ArrayList<>(items.size());
        for (Item item : items) {
            ids.add(item.id);
        }
        return ids;
    }

    @NonNull
    @Override
    public ViewHolder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        return new ViewHolder(ItemCategoryBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull ViewHolder holder, int position) {
        holder.bind(items.get(position), listener);
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static final class ViewHolder extends RecyclerView.ViewHolder {
        private final ItemCategoryBinding binding;

        ViewHolder(ItemCategoryBinding binding) {
            super(binding.getRoot());
            this.binding = binding;
        }

        @SuppressLint("ClickableViewAccessibility")
        void bind(Item item, Listener listener) {
            binding.nameText.setText(item.name);
            binding.countText.setText(binding.getRoot().getContext()
                    .getString(R.string.category_account_count, item.accountCount));
            binding.editButton.setOnClickListener(v -> listener.onEdit(item));
            binding.deleteButton.setOnClickListener(v -> listener.onDelete(item));
            binding.dragHandle.setVisibility(item.draggable ? View.VISIBLE : View.GONE);
            binding.dragHandle.setOnTouchListener((v, event) -> {
                if (item.draggable && event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                    listener.onStartDrag(this);
                    return true;
                }
                return false;
            });
        }
    }
}
